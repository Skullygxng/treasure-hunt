//
//  PlacementARView.swift
//  Treasure Hunt
//

import SwiftUI
import ARKit
import SceneKit
import CoreLocation
import simd

/// What the hider's placement camera reports back to SwiftUI.
final class PlacementState: ObservableObject {
    @Published private(set) var hasMarker = false

    /// Where the floating marker sits in the AR world, and where the phone is.
    /// Read when the hider taps Place, so it is deliberately not published every frame.
    private(set) var markerPosition: SIMD3<Float>?
    private(set) var cameraPosition: SIMD3<Float>?
    private(set) var northDirection = SIMD3<Float>(0, 0, -1)
    private(set) var eastDirection = SIMD3<Float>(1, 0, 0)

    fileprivate func update(marker: SIMD3<Float>, camera: SIMD3<Float>, north: SIMD3<Float>, east: SIMD3<Float>) {
        markerPosition = marker
        cameraPosition = camera
        northDirection = north
        eastDirection = east
        if !hasMarker {
            DispatchQueue.main.async { self.hasMarker = true }
        }
    }

    /// The real-world coordinate of the marker, measured from the hider's own position.
    func coordinate(from origin: CLLocationCoordinate2D) -> CLLocationCoordinate2D? {
        guard let marker = markerPosition, let camera = cameraPosition else { return nil }
        let delta = marker - camera
        let north = simd_dot(delta, northDirection)
        let east = simd_dot(delta, eastDirection)
        return GeoMath.coordinate(from: origin, east: Double(east), north: Double(north))
    }
}

/// The hider's camera: the clue hangs in mid-air wherever they point, and drops onto
/// the ground under their aim. Tapping Place records that exact spot's coordinate.
struct PlacementARView: UIViewRepresentable {
    let emoji: String
    let kind: GeoTarget.Kind
    let tracker: GeoTracker
    let state: PlacementState

    func makeCoordinator() -> Coordinator {
        Coordinator(emoji: emoji, kind: kind, tracker: tracker, state: state)
    }

    func makeUIView(context: Context) -> ARSCNView {
        let view = ARSCNView(frame: .zero)
        view.delegate = context.coordinator
        view.automaticallyUpdatesLighting = true
        view.antialiasingMode = .multisampling4X
        view.scene = SCNScene()
        view.backgroundColor = .black

        let configuration = ARWorldTrackingConfiguration()
        configuration.worldAlignment = .gravity
        configuration.planeDetection = [.horizontal]
        view.session.run(configuration, options: [.resetTracking, .removeExistingAnchors])
        return view
    }

    func updateUIView(_ uiView: ARSCNView, context: Context) {}

    static func dismantleUIView(_ uiView: ARSCNView, coordinator: Coordinator) {
        uiView.session.pause()
    }

    final class Coordinator: NSObject, ARSCNViewDelegate {
        private let tracker: GeoTracker
        private let state: PlacementState
        private let emoji: String
        private let kind: GeoTarget.Kind
        private var preview: SCNNode?
        private var north = NorthReference()

        init(emoji: String, kind: GeoTarget.Kind, tracker: GeoTracker, state: PlacementState) {
            self.emoji = emoji
            self.kind = kind
            self.tracker = tracker
            self.state = state
            super.init()
        }

        func renderer(_ renderer: any SCNSceneRenderer, updateAtTime time: TimeInterval) {
            guard let sceneView = renderer as? ARSCNView,
                  let frame = sceneView.session.currentFrame else { return }

            north.update(cameraTransform: frame.camera.transform, headingDegrees: tracker.heading)

            let transform = frame.camera.transform
            let cameraPosition = SIMD3<Float>(transform.columns.3.x,
                                              transform.columns.3.y,
                                              transform.columns.3.z)

            if preview == nil {
                let node = kind == .treasure ? ARFactory.chestNode() : ARFactory.clueNode(emoji: emoji)
                node.opacity = 0.92
                sceneView.scene.rootNode.addChildNode(node)
                preview = node
            }

            let forward = SIMD3<Float>(-transform.columns.2.x,
                                       -transform.columns.2.y,
                                       -transform.columns.2.z)

            var marker: SIMD3<Float>?

            let query = ARRaycastQuery(origin: cameraPosition,
                                       direction: forward,
                                       allowing: .estimatedPlane,
                                       alignment: .horizontal)
            if let result = sceneView.session.raycast(query).first {
                let column = result.worldTransform.columns.3
                let hit = SIMD3<Float>(column.x, column.y, column.z)
                if simd_distance(hit, cameraPosition) < 14 {
                    marker = hit
                }
            }

            if marker == nil {
                // Pointed at the horizon: place it a few steps ahead instead.
                var flat = SIMD3<Float>(forward.x, 0, forward.z)
                if simd_length(flat) < 0.1 {
                    flat = north.direction
                }
                flat = simd_normalize(flat)
                var fallback = cameraPosition + flat * 4
                fallback.y = cameraPosition.y - 1.15
                marker = fallback
            }

            guard let marker else { return }
            preview?.isHidden = false
            preview?.simdPosition = marker

            state.update(marker: marker,
                         camera: cameraPosition,
                         north: north.direction,
                         east: north.east)
        }
    }
}
