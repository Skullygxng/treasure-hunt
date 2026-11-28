//
//  GeoMath.swift
//  Treasure Hunt
//

import Foundation
import CoreLocation

/// Turns between degrees on the map and metres on the ground.
/// Good to a few centimetres over the tens of metres a hunt spans.
enum GeoMath {
    static let metersPerDegreeLatitude: Double = 111_132

    static func metersPerDegreeLongitude(at latitude: Double) -> Double {
        max(1, 111_320 * cos(latitude * .pi / 180))
    }

    /// How far east and north the target lies from the origin, in metres.
    static func offset(from origin: CLLocationCoordinate2D,
                       to target: CLLocationCoordinate2D) -> (east: Double, north: Double) {
        let east = (target.longitude - origin.longitude) * metersPerDegreeLongitude(at: origin.latitude)
        let north = (target.latitude - origin.latitude) * metersPerDegreeLatitude
        return (east, north)
    }

    /// The place that many metres east and north of the origin.
    static func coordinate(from origin: CLLocationCoordinate2D,
                           east: Double,
                           north: Double) -> CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: origin.latitude + north / metersPerDegreeLatitude,
                               longitude: origin.longitude + east / metersPerDegreeLongitude(at: origin.latitude))
    }

    static func distance(from origin: CLLocationCoordinate2D,
                         to target: CLLocationCoordinate2D) -> Double {
        let offset = offset(from: origin, to: target)
        return (offset.east * offset.east + offset.north * offset.north).squareRoot()
    }

    /// Degrees clockwise from north: 0 points north, 90 points east.
    static func bearing(from origin: CLLocationCoordinate2D,
                        to target: CLLocationCoordinate2D) -> Double {
        let offset = offset(from: origin, to: target)
        var degrees = atan2(offset.east, offset.north) * 180 / .pi
        if degrees < 0 { degrees += 360 }
        return degrees
    }

    static func formatted(distance: Double) -> String {
        if distance < 10 { return String(format: "%.1f m", distance) }
        if distance < 1_000 { return "\(Int(distance.rounded())) m" }
        return String(format: "%.1f km", distance / 1_000)
    }

    static func accuracyText(_ accuracy: Double) -> String {
        guard accuracy > 0 else { return "unknown" }
        return "± \(Int(max(1, accuracy.rounded()))) m"
    }
}
