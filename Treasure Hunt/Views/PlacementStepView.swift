//
//  PlacementStepView.swift
//  Treasure Hunt
//

import SwiftUI
import UIKit
import ARKit
import CoreLocation

/// The hider aims at the spot and the marker sits there in AR. Tapping Place turns the
/// marker's place in the AR world into a real coordinate, measured from the hider's own
/// position, so it can be found again by anyone, on any phone, later.
struct PlacementStepView: View {
    let emoji: String
    let kind: GeoTarget.Kind
    let onBack: () -> Void
    let onPlace: (CLLocationCoordinate2D, Double) -> Void

    @StateObject private var tracker = GeoTracker()
    @StateObject private var state = PlacementState()

    private var usesAR: Bool { HuntViewSupport.isSupported }

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            if usesAR {
                PlacementARView(emoji: emoji, kind: kind, tracker: tracker, state: state)
                    .ignoresSafeArea()
                reticle
            } else {
                noARCamera
            }

            VStack(spacing: 0) {
                topBar
                Spacer(minLength: 0)
                bottomCard
            }
            .padding(.horizontal, 18)
            .padding(.top, 10)
            .padding(.bottom, 16)
        }
        .onAppear { tracker.start() }
        .onDisappear { tracker.stop() }
    }

    // MARK: - Pieces

    private var topBar: some View {
        ZStack {
            Text(kind == .treasure ? "Place the chest" : "Place the clue")
                .font(.system(size: 15, weight: .semibold, design: .rounded))
                .foregroundStyle(Palette.sand)
            HStack {
                Button {
                    onBack()
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Palette.sand)
                        .frame(width: 38, height: 38)
                        .background(Circle().fill(Color.black.opacity(0.42)))
                }
                Spacer()
            }
        }
    }

    private var reticle: some View {
        VStack {
            Spacer()
            ZStack {
                Circle()
                    .strokeBorder(Palette.gold.opacity(0.85), lineWidth: 2)
                    .frame(width: 26, height: 26)
                Circle()
                    .fill(Palette.gold.opacity(0.9))
                    .frame(width: 5, height: 5)
            }
            Spacer()
        }
        .allowsHitTesting(false)
    }

    private var noARCamera: some View {
        ZStack {
            Palette.deep.ignoresSafeArea()
            VStack(spacing: 18) {
                Spacer()
                Text(emoji)
                    .font(.system(size: 72))
                Text("No AR on this device")
                    .font(.system(size: 22, weight: .bold, design: .rounded))
                    .foregroundStyle(Palette.sand)
                Text("You can still hide it right where you are standing — the seeker will be guided to this exact spot.")
                    .font(.system(size: 14))
                    .foregroundStyle(Palette.mist)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 30)
                Spacer()
            }
        }
    }

    private var positionedText: String {
        guard let location = tracker.location else { return "Looking for your position…" }
        return "Your GPS is accurate to \(GeoMath.accuracyText(location.horizontalAccuracy))"
    }

    private var canPlace: Bool {
        guard tracker.location != nil else { return false }
        return usesAR ? state.hasMarker : true
    }

    private var bottomCard: some View {
        VStack(spacing: 12) {
            if tracker.isDenied {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Location is off")
                        .font(.system(size: 16, weight: .semibold, design: .rounded))
                        .foregroundStyle(Palette.sand)
                    Text("Treasure Hunt needs your location to remember where the clue is. Turn it on in Settings, then come back.")
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.mist)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Open Settings") { openSettings() }
                        .buttonStyle(QuietButtonStyle())
                }
            } else {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "location.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(Palette.gold)
                        .padding(.top, 2)
                    Text(positionedText)
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.mist)
                    Spacer(minLength: 0)
                }

                if usesAR {
                    Button("Place it here") { place(usingMarker: true) }
                        .buttonStyle(GoldButtonStyle())
                        .disabled(!canPlace)

                    Button("At my feet instead") { place(usingMarker: false) }
                        .buttonStyle(QuietButtonStyle())
                        .disabled(tracker.location == nil)
                } else {
                    Button("Place it at my spot") { place(usingMarker: false) }
                        .buttonStyle(GoldButtonStyle())
                        .disabled(!canPlace)
                }
            }
        }
        .padding(16)
        .background(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(Color.black.opacity(0.55))
        )
    }

    private func place(usingMarker: Bool) {
        guard let location = tracker.location else { return }
        let accuracy = max(1, location.horizontalAccuracy)
        if usingMarker, let coordinate = state.coordinate(from: location.coordinate) {
            onPlace(coordinate, accuracy)
        } else {
            onPlace(location.coordinate, accuracy)
        }
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}

/// ARKit cannot run in the Simulator, so the app checks before showing a camera.
enum HuntViewSupport {
    static var isSupported: Bool {
        ARWorldTrackingConfiguration.isSupported
    }
}
