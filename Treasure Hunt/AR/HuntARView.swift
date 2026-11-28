//
//  HuntARView.swift
//  Treasure Hunt
//

import SwiftUI
import ARKit
import SceneKit
import CoreLocation
import simd

/// Something in the real world worth standing in front of: a clue, or the treasure.
struct GeoTarget: Identifiable, Equatable {
    enum Kind: Equatable { case clue, treasure }

    let id: UUID
    let kind: Kind
    let emoji: String
    let latitude: Double
    let longitude: Double
    let accuracy: Double

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

/// The camera view the seeker looks through.
///
/// Every target is pinned to a real coordinate. Each frame the AR world is turned into
/// compass space (using the camera's forward direction and the phone's heading), and the
/// target is put where that coordinate really is — metres east and north of the phone.
/// Nothing has to be scanned beforehand, so it works in any street, park or room.
struct HuntARView: UIViewRepresentable {
    let targets: [GeoTarget]
    let tracker: GeoTracker
    var openedTargetIDs: Set<UUID> = []
    var onSelect: (GeoTarget) -> Void = { _ in }

    static var isSupported: Bool { ARWorldTrackingConfiguration.isSupported }

    func makeCoordinator() -> Coordinator {
        Coordinator(tracker: tracker, targets: targets, openedTargetIDs: openedTargetIDs, onSelect: onSelect)
    }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        view.delegate = context.coordinator
        view.automaticallyUpdatesLighting = true
        view.antialiasingMode = .multisampling4X
        view.preferredFramesPerSecond = 60
        view.scene = SCNScene()
        view.backgroundColor = .black

        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.handleTap(_:)))
        view.addGestureRecognizer(tap)
        context.coordinator.view = view

        let configuration = ARWorldTrackingConfiguration()
        configuration.worldAlignment = .gravity
        configuration.planeDetection = [.horizontal]
        view.session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
        return view
    }

    func updateUIView(_ uiView: ARSCNView, context: Context) {
        context.coordinator.targets = targets
        context.coordinator.openedTargetIDs = openedTargetIDs
    }

    static func dismantleUIView(_ uiView: ARSCNView, coordinator: Coordinator) {
        uiView.session.pause()
    }

    // MARK: - Coordinator

    final class Coordinator: NSObject, ARSCNViewDelegate {
        weak var view: ARSCNView?

        private let tracker: GeoTracker
        private let onSelect: (GeoTarget) -> Void
        private let lock = NSLock()

        private var storedTargets: [GeoTarget] = []
        private var storedOpenedIDs: Set<UUID> = []
        private var screenPositions: [UUID: CGPoint] = [:]

        private var nodes: [UUID: SCNNode] = [:]
        private var groundHeights: [UUID: Float] = [:]
        private var positioned: Set<UUID> = []
        private var openedChests: Set<UUID> = []

        private var north = NorthReference()
        private var lastGroundProbe: TimeInterval = 0

        init(tracker: GeoTracker,
             targets: [GeoTarget],
             openedTargetIDs: Set<UUID>,
             onSelect: @escaping (GeoTarget) -> Void) {
            self.tracker = tracker
            self.storedTargets = targets
            self.storedOpenedIDs = openedTargetIDs
            self.onSelect = onSelect
            super.init()
        }

        var targets: [GeoTarget] {
            get {
                lock.lock()
                defer { lock.unlock() }
                return storedTargets
            }
            set {
                lock.lock()
                storedTargets = newValue
                lock.unlock()
            }
        }

        var openedTargetIDs: Set<UUID> {
            get {
                lock.lock()
                defer { lock.unlock() }
                return storedOpenedIDs
            }
            set {
                lock.lock()
                storedOpenedIDs = newValue
                lock.unlock()
            }
        }

        func renderer(_ renderer: any SCNSceneRenderer, updateAtTime time: TimeInterval) {
            guard let sceneView = renderer as? ARSCNView,
                  let frame = sceneView.session.currentFrame,
                  let location = tracker.location else { return }

            let targets = self.targets
            let openedIDs = self.openedTargetIDs

            north.update(cameraTransform: frame.camera.transform, headingDegrees: tracker.heading)

            let transform = frame.camera.transform
            let cameraPosition = SIMD3<Float>(transform.columns.3.x,
                                              transform.columns.3.y,
                                              transform.columns.3.z)
            let northDirection = north.direction
            let eastDirection = north.east

            syncNodes(for: targets, in: sceneView)

            let shouldProbeGround = time - lastGroundProbe > 0.6
            if shouldProbeGround { lastGroundProbe = time }

            var projected: [UUID: CGPoint] = [:]

            for target in targets {
                guard let node = nodes[target.id] else { continue }

                let offset = GeoMath.offset(from: location.coordinate, to: target.coordinate)
                let distance = (offset.east * offset.east + offset.north * offset.north).squareRoot()

                if distance > 140 {
                    node.isHidden = true
                    continue
                }
                node.isHidden = false

                let flat = cameraPosition
                    + northDirection * Float(offset.north)
                    + eastDirection * Float(offset.east)

                var desired = flat
                if let ground = groundHeights[target.id] {
                    desired.y = ground
                } else if distance < 50, shouldProbeGround,
                          let ground = groundHeight(under: flat, in: sceneView) {
                    groundHeights[target.id] = ground
                    desired.y = ground
                } else {
                    desired.y = cameraPosition.y - 1.15
                }

                if positioned.contains(target.id), distance <= 25 {
                    node.simdPosition = node.simdPosition + (desired - node.simdPosition) * 0.08
                } else {
                    node.simdPosition = desired
                    positioned.insert(target.id)
                }

                if target.kind == .treasure, openedIDs.contains(target.id), !openedChests.contains(target.id) {
                    openedChests.insert(target.id)
                    ARFactory.openChest(node)
                }

                let lift: Float = target.kind == .treasure ? ARFactory.chestHeight : ARFactory.clueHeight
                let anchor = node.simdPosition + SIMD3<Float>(0, lift, 0)
                let point = sceneView.projectPoint(SCNVector3(anchor.x, anchor.y, anchor.z))
                if point.z > 0, point.z < 1 {
                    projected[target.id] = CGPoint(x: CGFloat(point.x), y: CGFloat(point.y))
                }
            }

            lock.lock()
            screenPositions = projected
            lock.unlock()
        }

        private func syncNodes(for targets: [GeoTarget], in sceneView: ARSCNView) {
            let ids = Set(targets.map { $0.id })

            let stale = nodes.keys.filter { !ids.contains($0) }
            for id in stale {
                nodes[id]?.removeFromParentNode()
                nodes[id] = nil
                groundHeights[id] = nil
                positioned.remove(id)
                openedChests.remove(id)
            }

            for target in targets where nodes[target.id] == nil {
                let node: SCNNode
                switch target.kind {
                case .clue: node = ARFactory.clueNode(emoji: target.emoji)
                case .treasure: node = ARFactory.chestNode()
                }
                node.name = target.id.uuidString
                node.isHidden = true
                sceneView.scene.rootNode.addChildNode(node)
                nodes[target.id] = node
            }
        }

        private func groundHeight(under position: SIMD3<Float>, in sceneView: ARSCNView) -> Float? {
            let origin = SIMD3<Float>(position.x, position.y + 1.5, position.z)
            let query = ARRaycastQuery(origin: origin,
                                       direction: SIMD3<Float>(0, -1, 0),
                                       allowing: .estimatedPlane,
                                       alignment: .horizontal)
            guard let result = sceneView.session.raycast(query).first else { return nil }
            return result.worldTransform.columns.3.y
        }

        /// A tap near a floating marker counts as tapping the marker itself.
        @objc func handleTap(_ gesture: UITapGestureRecognizer) {
            guard let gestureView = gesture.view else { return }
            let point = gesture.location(in: gestureView)

            lock.lock()
            let positions = screenPositions
            lock.unlock()

            var best: (target: GeoTarget, separation: CGFloat)?
            for target in targets {
                guard let candidate = positions[target.id] else { continue }
                let separation = hypot(candidate.x - point.x, candidate.y - point.y)
                guard separation < 130 else { continue }
                if best == nil || separation < best!.separation {
                    best = (target, separation)
                }
            }

            if let best {
                onSelect(best.target)
            }
        }
    }
}
