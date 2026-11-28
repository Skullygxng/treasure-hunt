//
//  AddClueView.swift
//  Treasure Hunt
//

import SwiftUI
import CoreLocation

struct AddClueView: View {
    @EnvironmentObject private var store: HuntStore
    @Environment(\.dismiss) private var dismiss

    let huntID: UUID

    @State private var emoji = "🗝️"
    @State private var riddle = ""
    @State private var isPlacing = false

    private let emojis = ["🗝️", "🔍", "🧭", "💎", "🪙", "🏴‍☠️",
                          "🗺️", "📜", "🕯️", "🔮", "🐾", "🍀",
                          "🎁", "🕵️", "🐚", "⭐️", "🌙", "🦜",
                          "🪝", "⚱️", "🥾", "🧿", "🌿", "🫙"]

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            if isPlacing {
                PlacementStepView(emoji: emoji,
                                  kind: .clue,
                                  onBack: { isPlacing = false },
                                  onPlace: { coordinate, accuracy in save(at: coordinate, accuracy: accuracy) })
            } else {
                compose
            }
        }
    }

    private var compose: some View {
        VStack(spacing: 0) {
            ZStack {
                Text("New clue")
                    .font(.system(size: 15, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                HStack {
                    Button("Cancel") { dismiss() }
                        .foregroundStyle(Palette.mist)
                    Spacer()
                }
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 14)

            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    SectionLabel(text: "Pick a marker")

                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 6), spacing: 10) {
                        ForEach(emojis, id: \.self) { candidate in
                            Button {
                                emoji = candidate
                            } label: {
                                Text(candidate)
                                    .font(.system(size: 23))
                                    .frame(width: 46, height: 46)
                                    .background(
                                        Circle().fill(emoji == candidate ? Palette.gold.opacity(0.85) : Palette.deep)
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    SectionLabel(text: "Write the riddle")

                    TextField("",
                              text: $riddle,
                              prompt: Text("What will they read when they get here?").foregroundStyle(Palette.mist),
                              axis: .vertical)
                        .font(.system(size: 16))
                        .foregroundStyle(Palette.sand)
                        .lineLimit(3...6)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.deep))

                    Text("Next you'll point the camera at the spot. Stand where the clue should be found, aim at the ground, and tap Place.")
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.mist)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }

            Button("Next: place it") { isPlacing = true }
                .buttonStyle(GoldButtonStyle())
                .disabled(riddle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .padding(.horizontal, 20)
                .padding(.bottom, 16)
        }
    }

    private func save(at coordinate: CLLocationCoordinate2D, accuracy: Double) {
        let clue = Clue(emoji: emoji,
                        riddle: riddle.trimmingCharacters(in: .whitespacesAndNewlines),
                        latitude: coordinate.latitude,
                        longitude: coordinate.longitude,
                        accuracy: accuracy)
        store.addClue(clue, to: huntID)
        dismiss()
    }
}
