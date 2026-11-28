//
//  ARFactory.swift
//  Treasure Hunt
//

import UIKit
import SceneKit
import ARKit

/// Builds the floating clues and the treasure chest out of SceneKit primitives.
enum ARFactory {
    static let gold = UIColor(red: 0.95, green: 0.76, blue: 0.32, alpha: 1)
    static let wood = UIColor(red: 0.33, green: 0.20, blue: 0.11, alpha: 1)
    static let chestHeight: Float = 0.4
    static let clueHeight: Float = 0.62

    // MARK: - Clues

    /// A floating emoji over a glowing ring on the ground. The node's origin sits on the ground.
    static func clueNode(emoji: String) -> SCNNode {
        let container = SCNNode()

        let ring = SCNNode(geometry: glowPlane(size: 1.25))
        ring.eulerAngles = SCNVector3(-Float.pi / 2, 0, 0)
        ring.position = SCNVector3(0, 0.02, 0)
        container.addChildNode(ring)

        let marker = SCNNode()
        marker.position = SCNVector3(0, clueHeight, 0)
        container.addChildNode(marker)

        let halo = SCNNode(geometry: glowPlane(size: 0.95))
        halo.constraints = [SCNBillboardConstraint()]
        marker.addChildNode(halo)

        let plane = SCNPlane(width: 0.46, height: 0.46)
        let material = SCNMaterial()
        material.diffuse.contents = emojiImage(emoji)
        material.lightingModel = .constant
        material.blendMode = .alpha
        material.isDoubleSided = true
        material.writesToDepthBuffer = false
        plane.materials = [material]
        let glyph = SCNNode(geometry: plane)
        glyph.constraints = [SCNBillboardConstraint()]
        marker.addChildNode(glyph)

        let pulse = SCNAction.sequence([
            SCNAction.scale(to: 1.15, duration: 1.1),
            SCNAction.scale(to: 0.92, duration: 1.1)
        ])
        halo.runAction(SCNAction.repeatForever(pulse))

        let bob = SCNAction.sequence([
            SCNAction.moveBy(x: 0, y: 0.09, z: 0, duration: 1.6),
            SCNAction.moveBy(x: 0, y: -0.09, z: 0, duration: 1.6)
        ])
        marker.runAction(SCNAction.repeatForever(bob))

        return container
    }

    // MARK: - Treasure

    /// A wooden chest with gold bands and a hinged lid, sitting on the ground.
    static func chestNode() -> SCNNode {
        let container = SCNNode()

        let ring = SCNNode(geometry: glowPlane(size: 1.7))
        ring.eulerAngles = SCNVector3(-Float.pi / 2, 0, 0)
        ring.position = SCNVector3(0, 0.015, 0)
        container.addChildNode(ring)

        let visual = SCNNode()
        container.addChildNode(visual)

        let body = SCNBox(width: 0.6, height: 0.34, length: 0.42, chamferRadius: 0.03)
        body.materials = [metal(color: wood, metallic: 0.05, roughness: 0.85)]
        let bodyNode = SCNNode(geometry: body)
        bodyNode.position = SCNVector3(0, 0.17, 0)
        visual.addChildNode(bodyNode)

        for x: Float in [-0.19, 0.19] {
            let band = SCNBox(width: 0.05, height: 0.36, length: 0.45, chamferRadius: 0.01)
            band.materials = [metal(color: gold, metallic: 0.9, roughness: 0.28)]
            let bandNode = SCNNode(geometry: band)
            bandNode.position = SCNVector3(x, 0.17, 0)
            visual.addChildNode(bandNode)
        }

        let lock = SCNBox(width: 0.11, height: 0.13, length: 0.03, chamferRadius: 0.015)
        lock.materials = [metal(color: gold, metallic: 0.9, roughness: 0.25)]
        let lockNode = SCNNode(geometry: lock)
        lockNode.position = SCNVector3(0, 0.26, 0.22)
        visual.addChildNode(lockNode)

        // Hinge at the back edge, so the lid swings up and back.
        let lidPivot = SCNNode()
        lidPivot.name = "lid-pivot"
        lidPivot.position = SCNVector3(0, 0.34, -0.21)
        visual.addChildNode(lidPivot)

        let lid = SCNBox(width: 0.6, height: 0.13, length: 0.42, chamferRadius: 0.03)
        lid.materials = [metal(color: wood, metallic: 0.05, roughness: 0.85)]
        let lidNode = SCNNode(geometry: lid)
        lidNode.position = SCNVector3(0, 0.065, 0.21)
        lidPivot.addChildNode(lidNode)

        for x: Float in [-0.19, 0.19] {
            let band = SCNBox(width: 0.05, height: 0.14, length: 0.44, chamferRadius: 0.01)
            band.materials = [metal(color: gold, metallic: 0.9, roughness: 0.28)]
            let bandNode = SCNNode(geometry: band)
            bandNode.position = SCNVector3(x, 0.06, 0.21)
            lidPivot.addChildNode(bandNode)
        }

        let float = SCNAction.sequence([
            SCNAction.moveBy(x: 0, y: 0.03, z: 0, duration: 2.0),
            SCNAction.moveBy(x: 0, y: -0.03, z: 0, duration: 2.0)
        ])
        visual.runAction(SCNAction.repeatForever(float))

        return container
    }

    /// Swings the lid open and throws a handful of golden sparks.
    static func openChest(_ node: SCNNode) {
        if let lid = node.childNode(withName: "lid-pivot", recursively: true),
           lid.action(forKey: "open") == nil {
            lid.runAction(SCNAction.rotateBy(x: -1.15, y: 0, z: 0, duration: 1.0), forKey: "open")
        }
        sparkles(on: node)
    }

    static func sparkles(on node: SCNNode) {
        for _ in 0..<24 {
            let spark = SCNSphere(radius: 0.018)
            spark.materials = [metal(color: gold, metallic: 0.6, roughness: 0.2)]
            let sparkNode = SCNNode(geometry: spark)
            sparkNode.position = SCNVector3(Float.random(in: -0.2...0.2),
                                            Float.random(in: 0.2...0.4),
                                            Float.random(in: -0.15...0.15))
            node.addChildNode(sparkNode)

            let duration = Double.random(in: 0.9...1.6)
            let rise = SCNAction.moveBy(x: CGFloat.random(in: -0.35...0.35),
                                        y: CGFloat.random(in: 0.6...1.4),
                                        z: CGFloat.random(in: -0.35...0.35),
                                        duration: duration)
            let fade = SCNAction.fadeOut(duration: duration)
            sparkNode.runAction(SCNAction.sequence([
                SCNAction.group([rise, fade]),
                SCNAction.removeFromParentNode()
            ]))
        }
    }

    // MARK: - Helpers

    static func emojiImage(_ emoji: String, size: CGFloat = 320) -> UIImage {
        let format = UIGraphicsImageRendererFormat.default()
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
        return renderer.image { _ in
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: size * 0.74)]
            let text = emoji as NSString
            let textSize = text.size(withAttributes: attributes)
            let rect = CGRect(x: (size - textSize.width) / 2,
                              y: (size - textSize.height) / 2,
                              width: textSize.width,
                              height: textSize.height)
            text.draw(in: rect, withAttributes: attributes)
        }
    }

    static func glowPlane(size: CGFloat) -> SCNPlane {
        let plane = SCNPlane(width: size, height: size)
        let material = SCNMaterial()
        material.diffuse.contents = glowImage()
        material.lightingModel = .constant
        material.blendMode = .add
        material.isDoubleSided = true
        material.writesToDepthBuffer = false
        plane.materials = [material]
        return plane
    }

    static func glowImage(size: CGFloat = 256) -> UIImage {
        let format = UIGraphicsImageRendererFormat.default()
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
        return renderer.image { context in
            let space = CGColorSpaceCreateDeviceRGB()
            let colors = [gold.withAlphaComponent(0.65).cgColor,
                          gold.withAlphaComponent(0.16).cgColor,
                          gold.withAlphaComponent(0).cgColor] as CFArray
            guard let gradient = CGGradient(colorsSpace: space, colors: colors, locations: [0, 0.55, 1]) else { return }
            let center = CGPoint(x: size / 2, y: size / 2)
            context.cgContext.drawRadialGradient(gradient,
                                                startCenter: center,
                                                startRadius: 0,
                                                endCenter: center,
                                                endRadius: size / 2,
                                                options: [])
        }
    }

    static func metal(color: UIColor, metallic: CGFloat, roughness: CGFloat) -> SCNMaterial {
        let material = SCNMaterial()
        material.diffuse.contents = color
        material.metalness.contents = metallic
        material.roughness.contents = roughness
        material.lightingModel = .physicallyBased
        return material
    }
}
