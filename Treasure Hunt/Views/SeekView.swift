//
//  SeekView.swift
//  Treasure Hunt
//

import SwiftUI
import CoreLocation

struct SeekView: View {
    @EnvironmentObject private var store: HuntStore
    @Environment(\.dismiss) private var dismiss

    let huntID: UUID

    @StateObject private var tracker = GeoTracker()
    @State private var hasStarted = false
    @State private var activeClue: Clue?
    @State private var openedTreasureIDs: Set<UUID> = []
    @State private var isFinished = false
    @State private var showingExit = false

    private var hunt: Hunt? { store.hunt(withID: huntID) }

    /// What is still out there: every unfound clue, and the chest once all clues are found.
    private var remainingTargets: [GeoTarget] {
        guard let hunt else { return [] }
        var list = hunt.clues
            .filter { !$0.isFound }
            .map { clue in
                GeoTarget(id: clue.id,
                          kind: .clue,
                          emoji: clue.emoji,
                          latitude: clue.latitude,
                          longitude: clue.longitude,
                          accuracy: clue.accuracy)
            }
        if hunt.foundCount == hunt.clues.count,
           let treasure = hunt.treasure,
           !treasure.isOpened || openedTreasureIDs.contains(treasure.id) {
            list.append(GeoTarget(id: treasure.id,
                                  kind: .treasure,
                                  emoji: "🎁",
                                  latitude: treasure.latitude,
                                  longitude: treasure.longitude,
                                  accuracy: treasure.accuracy))
        }
        return list
    }

    private var nearest: (target: GeoTarget, distance: Double, bearing: Double)? {
        guard let location = tracker.location else { return nil }
        var best: (GeoTarget, Double)?
        for target in remainingTargets {
            let distance = GeoMath.distance(from: location.coordinate, to: target.coordinate)
            if best == nil || distance < best!.1 {
                best = (target, distance)
            }
        }
        guard let best else { return nil }
        return (best.0, best.1, GeoMath.bearing(from: location.coordinate, to: best.0.coordinate))
    }

    // MARK: - Body

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            if HuntViewSupport.isSupported {
                HuntARView(targets: remainingTargets,
                           tracker: tracker,
                           openedTargetIDs: openedTreasureIDs,
                           onSelect: { target in select(target) })
                    .ignoresSafeArea()
            } else {
                backdrop
            }

            overlay
        }
        .statusBarHidden(true)
        .onAppear {
            tracker.start()
            if let hunt, hunt.isComplete {
                isFinished = true
            }
        }
        .onDisappear { tracker.stop() }
        .sheet(item: $activeClue) { clue in
            ClueRiddleSheet(clue: clue) {
                store.markClueFound(clue.id, in: huntID)
            }
        }
        .confirmationDialog("Leave the hunt?", isPresented: $showingExit, titleVisibility: .visible) {
            Button("Leave", role: .destructive) { dismiss() }
            Button("Keep hunting", role: .cancel) {}
        } message: {
            Text("Your progress is saved — you can pick it up again any time.")
        }
    }

    @ViewBuilder
    private var overlay: some View {
        if isFinished {
            completionView
        } else if !hasStarted {
            handoffView
        } else {
            VStack(spacing: 0) {
                topBar
                Spacer(minLength: 0)
                if let nearest, nearest.distance > 22 {
                    compassHint(nearest)
                }
                Spacer(minLength: 0)
                bottomBar
            }
            .padding(.horizontal, 18)
            .padding(.top, 8)
            .padding(.bottom, 14)
        }
    }

    private var backdrop: some View {
        ZStack {
            Palette.deep.ignoresSafeArea()
            Circle()
                .fill(Palette.card)
                .frame(width: 340, height: 340)
                .blur(radius: 60)
                .opacity(0.8)
        }
    }

    // MARK: - Hunting

    private var topBar: some View {
        HStack(spacing: 12) {
            Button {
                showingExit = true
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Palette.sand)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(Color.black.opacity(0.45)))
            }

            Spacer(minLength: 0)

            VStack(spacing: 1) {
                Text(hunt?.name ?? "Hunt")
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                Text("\(hunt?.foundCount ?? 0) of \(hunt?.clues.count ?? 0) clues")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Palette.gold)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .background(Capsule().fill(Color.black.opacity(0.45)))

            Spacer(minLength: 0)

            ProgressBadge(done: hunt?.doneSteps ?? 0, total: hunt?.totalSteps ?? 0)
        }
    }

    private func compassHint(_ nearest: (target: GeoTarget, distance: Double, bearing: Double)) -> some View {
        VStack(spacing: 14) {
            BearingNeedle(bearing: nearest.bearing, heading: tracker.heading, size: 172)

            Text("\(GeoMath.formatted(distance: nearest.distance)) that way")
                .font(.system(size: 14, weight: .semibold, design: .rounded))
                .foregroundStyle(Palette.sand)
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(Capsule().fill(Color.black.opacity(0.5)))
        }
        .allowsHitTesting(false)
    }

    private var bottomBar: some View {
        VStack(spacing: 12) {
            if let nearest {
                HStack(spacing: 14) {
                    EmojiBadge(emoji: nearest.target.emoji, size: 46)

                    VStack(alignment: .leading, spacing: 3) {
                        Text(title(for: nearest.target))
                            .font(.system(size: 15, weight: .semibold, design: .rounded))
                            .foregroundStyle(Palette.sand)
                        Text("\(GeoMath.formatted(distance: nearest.distance)) away")
                            .font(.system(size: 12))
                            .foregroundStyle(Palette.mist)
                    }

                    Spacer(minLength: 6)

                    if let action = actionTitle(for: nearest) {
                        Button(action) { select(nearest.target) }
                            .font(.system(size: 14, weight: .bold, design: .rounded))
                            .foregroundStyle(Palette.night)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 11)
                            .background(Capsule().fill(Palette.gold))
                            .opacity(nearest.distance > 12 ? 0.4 : 1)
                            .disabled(nearest.distance > 12)
                    }
                }
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 22, style: .continuous).fill(Color.black.opacity(0.5)))
            } else {
                Text(tracker.location == nil ? "Finding your position…" : "Nothing left to find")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Palette.sand)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(Capsule().fill(Color.black.opacity(0.5)))
            }
        }
    }

    private func title(for target: GeoTarget) -> String {
        switch target.kind {
        case .treasure:
            return "The treasure"
        case .clue:
            return "Clue \((hunt?.foundCount ?? 0) + 1) of \(hunt?.clues.count ?? 0)"
        }
    }

    private func actionTitle(for nearest: (target: GeoTarget, distance: Double, bearing: Double)) -> String? {
        switch nearest.target.kind {
        case .treasure: return "Open"
        case .clue: return "Read"
        }
    }

    // MARK: - Handoff and finish

    private var handoffView: some View {
        ZStack {
            Palette.night.opacity(0.97).ignoresSafeArea()

            VStack(spacing: 16) {
                Spacer()

                Image(systemName: "hand.wave.fill")
                    .font(.system(size: 42))
                    .foregroundStyle(Palette.gold)

                Text("Hand the phone over")
                    .font(.system(size: 32, weight: .bold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                    .multilineTextAlignment(.center)

                Text("\(hunt?.hiderName ?? "The hider") hid \(hunt?.clues.count ?? 0) clues and a treasure out there. Give the phone to the seeker — they walk, look through the camera, and find them.")
                    .font(.system(size: 15))
                    .foregroundStyle(Palette.mist)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                Spacer()

                Button("I'm the seeker — start") {
                    hasStarted = true
                    store.startSeeking(huntID)
                }
                .buttonStyle(GoldButtonStyle())

                Button("Not yet") { dismiss() }
                    .buttonStyle(QuietButtonStyle())
            }
            .padding(.horizontal, 26)
            .padding(.vertical, 30)
        }
    }

    private var completionView: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            VStack(spacing: 0) {
                Spacer(minLength: 12)

                Text("🎉")
                    .font(.system(size: 62))

                Text("Treasure found")
                    .font(.system(size: 32, weight: .bold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                    .padding(.top, 4)

                Text("\(hunt?.hiderName ?? "The hider") left it there for you.")
                    .font(.system(size: 14))
                    .foregroundStyle(Palette.mist)
                    .padding(.top, 4)

                if let message = hunt?.treasure?.message, !message.isEmpty {
                    Panel {
                        Text(message)
                            .font(.system(size: 20, weight: .semibold, design: .rounded))
                            .foregroundStyle(Palette.gold)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 22)
                }

                Panel(inset: 16) {
                    HStack(spacing: 0) {
                        stat(title: "Clues", value: "\(hunt?.foundCount ?? 0)/\(hunt?.clues.count ?? 0)")
                        Divider().overlay(Color.white.opacity(0.12))
                        stat(title: "Time", value: elapsedText(from: hunt?.startedAt, to: hunt?.finishedAt))
                    }
                }
                .padding(.top, 12)

                Spacer(minLength: 12)

                Button("Done") { dismiss() }
                    .buttonStyle(GoldButtonStyle())
            }
            .padding(.horizontal, 22)
            .padding(.vertical, 24)
        }
    }

    private func stat(title: String, value: String) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(.system(size: 19, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.sand)
            Text(title.uppercased())
                .font(.system(size: 10, weight: .bold, design: .rounded))
                .tracking(1)
                .foregroundStyle(Palette.mist)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Actions

    private func select(_ target: GeoTarget) {
        guard let hunt else { return }

        // You have to actually walk there: nothing opens from across the park.
        let distance = tracker.location.map { GeoMath.distance(from: $0.coordinate, to: target.coordinate) } ?? 0
        guard distance <= 15 else { return }

        switch target.kind {
        case .clue:
            guard let clue = hunt.clues.first(where: { $0.id == target.id }) else { return }
            activeClue = clue

        case .treasure:
            guard let treasure = hunt.treasure, !treasure.isOpened else { return }
            guard distance <= 12 else { return }
            openedTreasureIDs.insert(treasure.id)
            store.openTreasure(in: huntID)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.9) {
                isFinished = true
            }
        }
    }
}

struct ClueRiddleSheet: View {
    @Environment(\.dismiss) private var dismiss

    let clue: Clue
    let onFound: () -> Void

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            VStack(spacing: 18) {
                Text(clue.emoji)
                    .font(.system(size: 62))

                Text("A CLUE")
                    .font(.system(size: 11, weight: .bold, design: .rounded))
                    .tracking(2.2)
                    .foregroundStyle(Palette.gold)

                Text(clue.riddle)
                    .font(.system(size: 22, weight: .semibold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                Spacer(minLength: 0)

                Button("I found this one") {
                    onFound()
                    dismiss()
                }
                .buttonStyle(GoldButtonStyle())

                Button("Not yet") { dismiss() }
                    .buttonStyle(QuietButtonStyle())
            }
            .padding(24)
        }
        .presentationDetents([.height(440), .large])
        .presentationBackground(Palette.night)
    }
}
