//
//  AddTreasureView.swift
//  Treasure Hunt
//

import SwiftUI
import CoreLocation

struct AddTreasureView: View {
    @EnvironmentObject private var store: HuntStore
    @Environment(\.dismiss) private var dismiss

    let huntID: UUID

    @State private var message = ""
    @State private var isPlacing = false

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            if isPlacing {
                PlacementStepView(emoji: "💎",
                                  kind: .treasure,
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
                Text("The treasure")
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
                    HStack(spacing: 14) {
                        Text("🎁").font(.system(size: 44))
                        VStack(alignment: .leading, spacing: 3) {
                            Text("The end of the hunt")
                                .font(.system(size: 17, weight: .semibold, design: .rounded))
                                .foregroundStyle(Palette.sand)
                            Text("A chest the seeker opens once every clue is found.")
                                .font(.system(size: 12))
                                .foregroundStyle(Palette.mist)
                        }
                    }
                    .padding(.top, 6)

                    SectionLabel(text: "What's inside?")

                    TextField("",
                              text: $message,
                              prompt: Text("A message for whoever gets here.").foregroundStyle(Palette.mist),
                              axis: .vertical)
                        .font(.system(size: 16))
                        .foregroundStyle(Palette.sand)
                        .lineLimit(3...6)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.deep))
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }

            Button("Next: place the chest") { isPlacing = true }
                .buttonStyle(GoldButtonStyle())
                .padding(.horizontal, 20)
                .padding(.bottom, 16)
        }
    }

    private func save(at coordinate: CLLocationCoordinate2D, accuracy: Double) {
        let treasure = Treasure(message: message.trimmingCharacters(in: .whitespacesAndNewlines),
                                latitude: coordinate.latitude,
                                longitude: coordinate.longitude,
                                accuracy: accuracy)
        store.setTreasure(treasure, on: huntID)
        dismiss()
    }
}
