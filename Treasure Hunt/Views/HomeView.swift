//
//  HomeView.swift
//  Treasure Hunt
//

import SwiftUI

enum Route: Hashable {
    case newHunt
    case hunt(UUID)
}

struct HomeView: View {
    @EnvironmentObject private var store: HuntStore
    @State private var path: [Route] = []

    var body: some View {
        NavigationStack(path: $path) {
            ZStack {
                Palette.night.ignoresSafeArea()

                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        header

                        Button {
                            path.append(.newHunt)
                        } label: {
                            Label("Hide a new hunt", systemImage: "mappin.and.ellipse")
                        }
                        .buttonStyle(GoldButtonStyle())

                        if store.hunts.isEmpty {
                            emptyState
                        } else {
                            huntList
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.top, 6)
                    .padding(.bottom, 44)
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Route.self) { route in
                switch route {
                case .newHunt:
                    NewHuntView { id in
                        path = [.hunt(id)]
                    }
                case .hunt(let id):
                    HuntScreen(huntID: id)
                }
            }
        }
        .tint(Palette.gold)
        .preferredColorScheme(.dark)
    }

    // MARK: - Sections

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "location.north.circle.fill")
                    .font(.system(size: 15))
                Text("TREASURE HUNT")
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .tracking(2.2)
            }
            .foregroundStyle(Palette.gold)

            Text("Hide clues in the real world.\nThen hunt them with the camera.")
                .font(.system(size: 28, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.sand)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var emptyState: some View {
        Panel {
            VStack(alignment: .leading, spacing: 14) {
                Text("No hunts yet")
                    .font(.system(size: 19, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.sand)

                Text("One player hides a few clues — a riddle at the old oak, one under the bench — and a treasure at the end. Then hand the phone over and let the other player follow the camera.")
                    .font(.system(size: 14))
                    .foregroundStyle(Palette.mist)
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 10) {
                    stepBadge("1", "Hide")
                    stepBadge("2", "Hand over")
                    stepBadge("3", "Seek")
                }
                .padding(.top, 2)
            }
        }
    }

    private func stepBadge(_ number: String, _ title: String) -> some View {
        HStack(spacing: 6) {
            Text(number)
                .font(.system(size: 11, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.night)
                .frame(width: 18, height: 18)
                .background(Circle().fill(Palette.gold))
            Text(title)
                .font(.system(size: 12, weight: .medium, design: .rounded))
                .foregroundStyle(Palette.mist)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .background(Capsule().fill(Palette.deep))
    }

    private var huntList: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(text: "Your hunts")

            ForEach(store.hunts) { hunt in
                NavigationLink(value: Route.hunt(hunt.id)) {
                    HuntRow(hunt: hunt)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

struct HuntRow: View {
    let hunt: Hunt

    private var leadEmoji: String {
        if hunt.isComplete { return "💎" }
        return hunt.clues.first?.emoji ?? "🧭"
    }

    private var subtitle: String {
        let clues = hunt.clues.count
        let clueWord = clues == 1 ? "clue" : "clues"
        if hunt.isComplete {
            return "Treasure found in \(elapsedText(from: hunt.startedAt, to: hunt.finishedAt))"
        }
        if hunt.isInProgress {
            return "\(hunt.foundCount) of \(clues) \(clueWord) found"
        }
        if hunt.isReady {
            return "\(clues) \(clueWord) · hidden by \(hunt.hiderName)"
        }
        return "\(clues) \(clueWord) hidden so far"
    }

    var body: some View {
        Panel(inset: 14) {
            HStack(spacing: 14) {
                EmojiBadge(emoji: leadEmoji, size: 50)

                VStack(alignment: .leading, spacing: 3) {
                    Text(hunt.name)
                        .font(.system(size: 16, weight: .semibold, design: .rounded))
                        .foregroundStyle(Palette.sand)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.mist)
                        .lineLimit(1)
                }

                Spacer(minLength: 8)

                StatusPill(text: hunt.statusText, isHighlighted: hunt.isComplete)
            }
        }
    }
}
