//
//  HuntScreen.swift
//  Treasure Hunt
//

import SwiftUI

enum HuntCover: String, Identifiable {
    case clue
    case treasure
    case seek

    var id: String { rawValue }
}

struct HuntScreen: View {
    @EnvironmentObject private var store: HuntStore
    @Environment(\.dismiss) private var dismiss

    let huntID: UUID

    @State private var cover: HuntCover?
    @State private var showingDelete = false

    private var hunt: Hunt? { store.hunt(withID: huntID) }

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            if let hunt {
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        summary(hunt)
                        cluesSection(hunt)
                        treasureSection(hunt)
                        if hunt.isComplete {
                            completedSection(hunt)
                        }
                    }
                    .padding(20)
                    .padding(.bottom, 24)
                }
            } else {
                Text("This hunt has been deleted.")
                    .font(.system(size: 15))
                    .foregroundStyle(Palette.mist)
            }
        }
        .navigationTitle(hunt?.name ?? "Hunt")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button("Delete hunt", role: .destructive) { showingDelete = true }
                } label: {
                    Image(systemName: "ellipsis.circle")
                        .foregroundStyle(Palette.sand)
                }
            }
        }
        .safeAreaInset(edge: .bottom) { startBar }
        .fullScreenCover(item: $cover) { cover in
            switch cover {
            case .clue:
                AddClueView(huntID: huntID)
            case .treasure:
                AddTreasureView(huntID: huntID)
            case .seek:
                SeekView(huntID: huntID)
            }
        }
        .confirmationDialog("Delete this hunt?", isPresented: $showingDelete, titleVisibility: .visible) {
            Button("Delete hunt", role: .destructive) {
                store.delete(huntID)
                dismiss()
            }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("The clues and the treasure go with it.")
        }
    }

    // MARK: - Sections

    private func summary(_ hunt: Hunt) -> some View {
        Panel {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    EmojiBadge(emoji: hunt.isComplete ? "💎" : "🧭", size: 52)

                    VStack(alignment: .leading, spacing: 3) {
                        Text(hunt.name)
                            .font(.system(size: 18, weight: .semibold, design: .rounded))
                            .foregroundStyle(Palette.sand)
                            .lineLimit(1)
                        Text("Hidden by \(hunt.hiderName)")
                            .font(.system(size: 12))
                            .foregroundStyle(Palette.mist)
                    }

                    Spacer(minLength: 6)
                    StatusPill(text: hunt.statusText, isHighlighted: hunt.isComplete)
                }

                Text(hunt.isComplete
                     ? "Finished in \(elapsedText(from: hunt.startedAt, to: hunt.finishedAt)) with \(hunt.foundCount) of \(hunt.clues.count) clues found."
                     : "Everything is pinned to a real place. When the seeker is ready, hand over the phone and press Start.")
                    .font(.system(size: 13))
                    .foregroundStyle(Palette.mist)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func cluesSection(_ hunt: Hunt) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                SectionLabel(text: "Clues")
                Spacer()
                Text("\(hunt.foundCount)/\(hunt.clues.count)")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.gold)
            }

            ForEach(hunt.clues) { clue in
                Panel(inset: 13) {
                    HStack(spacing: 12) {
                        EmojiBadge(emoji: clue.emoji, size: 42)

                        VStack(alignment: .leading, spacing: 3) {
                            Text(clue.riddle)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Palette.sand)
                                .lineLimit(2)
                            Text(clue.isFound ? "Found" : "Placed · \(GeoMath.accuracyText(clue.accuracy))")
                                .font(.system(size: 11))
                                .foregroundStyle(clue.isFound ? Palette.gold : Palette.mist)
                        }

                        Spacer(minLength: 6)

                        Menu {
                            Button("Remove clue", role: .destructive) {
                                store.removeClue(clue.id, from: hunt.id)
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Palette.mist)
                                .frame(width: 32, height: 32)
                        }
                    }
                }
            }

            Button {
                cover = .clue
            } label: {
                Label("Add a clue", systemImage: "plus")
            }
            .buttonStyle(QuietButtonStyle())
        }
    }

    private func treasureSection(_ hunt: Hunt) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(text: "Treasure")

            if let treasure = hunt.treasure {
                Panel(inset: 13) {
                    HStack(spacing: 12) {
                        EmojiBadge(emoji: treasure.isOpened ? "🎉" : "🎁", size: 42)

                        VStack(alignment: .leading, spacing: 3) {
                            Text(treasure.message.isEmpty ? "The chest" : treasure.message)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(Palette.sand)
                                .lineLimit(2)
                            Text(treasure.isOpened ? "Opened" : "Hidden · \(GeoMath.accuracyText(treasure.accuracy))")
                                .font(.system(size: 11))
                                .foregroundStyle(treasure.isOpened ? Palette.gold : Palette.mist)
                        }

                        Spacer(minLength: 6)

                        Menu {
                            Button("Remove treasure", role: .destructive) {
                                store.removeTreasure(from: hunt.id)
                            }
                        } label: {
                            Image(systemName: "ellipsis")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(Palette.mist)
                                .frame(width: 32, height: 32)
                        }
                    }
                }
            } else {
                Button {
                    cover = .treasure
                } label: {
                    Label("Hide the treasure", systemImage: "shippingbox")
                }
                .buttonStyle(QuietButtonStyle())
            }
        }
    }

    private func completedSection(_ hunt: Hunt) -> some View {
        Panel {
            VStack(alignment: .leading, spacing: 12) {
                Text("Hunt complete")
                    .font(.system(size: 17, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.sand)

                Text("\(hunt.hiderName) hid it, the seeker found it. Start again to watch someone else work it out.")
                    .font(.system(size: 13))
                    .foregroundStyle(Palette.mist)
                    .fixedSize(horizontal: false, vertical: true)

                Button("Reset progress") {
                    store.resetProgress(in: hunt.id)
                }
                .buttonStyle(QuietButtonStyle())
            }
        }
    }

    @ViewBuilder
    private var startBar: some View {
        if let hunt {
            VStack(spacing: 8) {
                if !hunt.isReady {
                    Text("Hide at least one clue and the treasure first.")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Palette.mist)
                }

                Button {
                    cover = .seek
                } label: {
                    Label(hunt.isComplete ? "Seek it again" : "Start the hunt",
                          systemImage: "camera.viewfinder")
                }
                .buttonStyle(GoldButtonStyle())
                .disabled(!hunt.isReady)
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 6)
            .background(Palette.night)
        }
    }

}
