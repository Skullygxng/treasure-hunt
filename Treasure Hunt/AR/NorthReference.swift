//
//  NorthReference.swift
//  Treasure Hunt
//

import Foundation
import simd

/// Works out which way north is inside an ARKit world, so a real-world coordinate
/// can be turned into a place in the AR scene.
///
/// ARKit's world starts wherever the camera happened to be, at whatever angle, so the
/// scene and the compass have no fixed relationship. This combines the camera's forward
/// direction (from ARKit) with the phone's compass heading (from CoreLocation) to find
/// north, and keeps refining it every frame.
struct NorthReference {
    private(set) var direction = SIMD3<Float>(0, 0, -1)
    private(set) var isCalibrated = false

    mutating func update(cameraTransform: simd_float4x4, headingDegrees: Double) {
        // The camera looks down its own -Z axis; flatten that to the ground plane.
        let forward = SIMD3<Float>(-cameraTransform.columns.2.x, 0, -cameraTransform.columns.2.z)
        let length = simd_length(forward)
        // Aimed straight up or down: no usable direction this frame.
        guard length > 0.25 else { return }

        let flat = forward / length
        let heading = headingDegrees * Double.pi / 180
        let northX = Double(flat.x) * cos(heading) + Double(flat.z) * sin(heading)
        let northZ = -Double(flat.x) * sin(heading) + Double(flat.z) * cos(heading)
        let candidate = simd_normalize(SIMD3<Float>(Float(northX), 0, Float(northZ)))

        if isCalibrated {
            // Smooth, so compass jitter does not make the treasure swim about.
            direction = simd_normalize(direction * 0.85 + candidate * 0.15)
        } else {
            direction = candidate
            isCalibrated = true
        }
    }

    /// East is a quarter turn clockwise from north, seen from above.
    var east: SIMD3<Float> {
        simd_normalize(simd_cross(direction, SIMD3<Float>(0, 1, 0)))
    }
}
