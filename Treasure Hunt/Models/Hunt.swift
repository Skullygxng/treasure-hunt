//
//  Hunt.swift
//  Treasure Hunt
//

import Foundation
import CoreLocation

/// One hunt: a set of clues hidden in the real world, and the treasure at the end.
struct Hunt: Identifiable, Codable, Hashable {
    var id = UUID()
    var name: String
    var hiderName: String
    var createdAt = Date()
    var startedAt: Date?
    var finishedAt: Date?
    var clues: [Clue] = []
    var treasure: Treasure?

    var foundCount: Int { clues.filter { $0.isFound }.count }

    /// Every clue is hidden and the treasure is waiting.
    var isReady: Bool { !clues.isEmpty && treasure != nil }

    var isComplete: Bool {
        isReady && foundCount == clues.count && (treasure?.isOpened ?? false)
    }

    var isInProgress: Bool { startedAt != nil && !isComplete }

    var totalSteps: Int { clues.count + 1 }

    var doneSteps: Int { foundCount + ((treasure?.isOpened ?? false) ? 1 : 0) }

    var progress: Double {
        guard isReady else { return 0 }
        return Double(doneSteps) / Double(totalSteps)
    }

    var statusText: String {
        if isComplete { return "Found" }
        if isInProgress { return "In progress" }
        if isReady { return "Ready to seek" }
        return "Empty"
    }
}

/// A single clue: an emoji floating in AR, hiding a riddle, at a real place.
struct Clue: Identifiable, Codable, Hashable {
    var id = UUID()
    var emoji: String
    var riddle: String
    var latitude: Double
    var longitude: Double
    /// How sure the hider's GPS was when the clue was placed, in metres.
    var accuracy: Double
    var isFound = false
    var foundAt: Date?

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

/// The chest at the end of the hunt, with a message from the hider.
struct Treasure: Identifiable, Codable, Hashable {
    var id = UUID()
    var message: String
    var latitude: Double
    var longitude: Double
    var accuracy: Double
    var isOpened = false
    var openedAt: Date?

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}
