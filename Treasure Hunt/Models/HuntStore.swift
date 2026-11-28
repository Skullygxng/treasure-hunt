//
//  HuntStore.swift
//  Treasure Hunt
//

import Foundation

/// Keeps every hunt, and the progress made on each, in a JSON file in the app's documents.
final class HuntStore: ObservableObject {
    @Published private(set) var hunts: [Hunt] = []

    private let fileURL: URL
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    init() {
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        fileURL = directory.appendingPathComponent("hunts.json")

        encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601

        load()
    }

    // MARK: - Reading

    func hunt(withID id: UUID) -> Hunt? {
        hunts.first { $0.id == id }
    }

    // MARK: - Hunts

    @discardableResult
    func createHunt(name: String, hiderName: String) -> Hunt {
        let hunt = Hunt(name: name, hiderName: hiderName)
        hunts.insert(hunt, at: 0)
        save()
        return hunt
    }

    func delete(_ huntID: UUID) {
        hunts.removeAll { $0.id == huntID }
        save()
    }

    // MARK: - Hiding

    func addClue(_ clue: Clue, to huntID: UUID) {
        mutate(huntID) { $0.clues.append(clue) }
    }

    func removeClue(_ clueID: UUID, from huntID: UUID) {
        mutate(huntID) { $0.clues.removeAll { $0.id == clueID } }
    }

    func setTreasure(_ treasure: Treasure, on huntID: UUID) {
        mutate(huntID) { $0.treasure = treasure }
    }

    func removeTreasure(from huntID: UUID) {
        mutate(huntID) { hunt in
            hunt.treasure = nil
            hunt.finishedAt = nil
        }
    }

    // MARK: - Seeking

    func startSeeking(_ huntID: UUID) {
        mutate(huntID) { hunt in
            if hunt.startedAt == nil { hunt.startedAt = Date() }
        }
    }

    func markClueFound(_ clueID: UUID, in huntID: UUID) {
        mutate(huntID) { hunt in
            guard let index = hunt.clues.firstIndex(where: { $0.id == clueID }) else { return }
            guard !hunt.clues[index].isFound else { return }
            hunt.clues[index].isFound = true
            hunt.clues[index].foundAt = Date()
        }
    }

    func openTreasure(in huntID: UUID) {
        mutate(huntID) { hunt in
            guard hunt.treasure != nil else { return }
            hunt.treasure?.isOpened = true
            hunt.treasure?.openedAt = Date()
            hunt.finishedAt = Date()
        }
    }

    func resetProgress(in huntID: UUID) {
        mutate(huntID) { hunt in
            for index in hunt.clues.indices {
                hunt.clues[index].isFound = false
                hunt.clues[index].foundAt = nil
            }
            hunt.treasure?.isOpened = false
            hunt.treasure?.openedAt = nil
            hunt.startedAt = nil
            hunt.finishedAt = nil
        }
    }

    // MARK: - Storage

    private func mutate(_ huntID: UUID, _ body: (inout Hunt) -> Void) {
        guard let index = hunts.firstIndex(where: { $0.id == huntID }) else { return }
        body(&hunts[index])
        save()
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL) else { return }
        guard let stored = try? decoder.decode([Hunt].self, from: data) else { return }
        hunts = stored
    }

    private func save() {
        guard let data = try? encoder.encode(hunts) else { return }
        try? data.write(to: fileURL, options: .atomic)
    }
}
