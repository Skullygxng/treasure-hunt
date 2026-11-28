//
//  Components.swift
//  Treasure Hunt
//

import SwiftUI

enum Palette {
    static let night = Color(red: 0.035, green: 0.070, blue: 0.145)
    static let deep = Color(red: 0.063, green: 0.106, blue: 0.188)
    static let card = Color(red: 0.094, green: 0.145, blue: 0.239)
    static let gold = Color(red: 0.949, green: 0.757, blue: 0.318)
    static let sand = Color(red: 0.937, green: 0.898, blue: 0.812)
    static let mist = Color(red: 0.663, green: 0.706, blue: 0.780)
}

struct Panel<Content: View>: View {
    private let inset: CGFloat
    private let content: Content

    init(inset: CGFloat = 18, @ViewBuilder content: () -> Content) {
        self.inset = inset
        self.content = content()
    }

    var body: some View {
        content
            .padding(inset)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .fill(Palette.card)
                    .overlay(
                        RoundedRectangle(cornerRadius: 22, style: .continuous)
                            .strokeBorder(Color.white.opacity(0.06), lineWidth: 1)
                    )
            )
    }
}

struct GoldButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 17, weight: .semibold, design: .rounded))
            .foregroundStyle(Palette.night)
            .frame(maxWidth: .infinity)
            .frame(height: 54)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(Palette.gold.opacity(isEnabled ? 1 : 0.3))
            )
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.spring(response: 0.28, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

struct QuietButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .medium, design: .rounded))
            .foregroundStyle(Palette.sand)
            .frame(maxWidth: .infinity)
            .frame(height: 50)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(Color.white.opacity(0.18), lineWidth: 1)
            )
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

struct EmojiBadge: View {
    let emoji: String
    var size: CGFloat = 46

    var body: some View {
        Text(emoji)
            .font(.system(size: size * 0.52))
            .frame(width: size, height: size)
            .background(Circle().fill(Palette.deep))
            .overlay(Circle().strokeBorder(Color.white.opacity(0.07), lineWidth: 1))
    }
}

struct StatusPill: View {
    let text: String
    let isHighlighted: Bool

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 10, weight: .bold, design: .rounded))
            .tracking(0.8)
            .foregroundStyle(isHighlighted ? Palette.night : Palette.mist)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(
                Capsule().fill(isHighlighted ? Palette.gold : Color.white.opacity(0.08))
            )
    }
}

struct ProgressBadge: View {
    let done: Int
    let total: Int

    var body: some View {
        let fraction = total > 0 ? min(1, max(0, Double(done) / Double(total))) : 0
        ZStack {
            Circle().stroke(Color.white.opacity(0.18), lineWidth: 3)
            Circle()
                .trim(from: 0, to: fraction)
                .stroke(Palette.gold, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text("\(done)/\(total)")
                .font(.system(size: 11, weight: .bold, design: .rounded))
                .foregroundStyle(Palette.sand)
        }
        .frame(width: 46, height: 46)
        .padding(6)
        .background(Circle().fill(Color.black.opacity(0.42)))
    }
}

/// A compass needle that points at a bearing, with the phone's heading taken into account.
struct BearingNeedle: View {
    let bearing: Double
    let heading: Double
    var size: CGFloat = 150

    var body: some View {
        let angle = bearing - heading
        ZStack {
            Circle()
                .fill(Color.black.opacity(0.35))
                .overlay(Circle().strokeBorder(Palette.gold.opacity(0.35), lineWidth: 1.5))
            Circle()
                .strokeBorder(Color.white.opacity(0.06), lineWidth: 1)
                .padding(14)
            Image(systemName: "location.north.fill")
                .font(.system(size: size * 0.36, weight: .bold))
                .foregroundStyle(Palette.gold)
                .rotationEffect(.degrees(angle))
                .animation(.easeOut(duration: 0.18), value: angle)
        }
        .frame(width: size, height: size)
    }
}

struct SectionLabel: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold, design: .rounded))
            .tracking(1.4)
            .foregroundStyle(Palette.mist)
    }
}

func elapsedText(from start: Date?, to end: Date?) -> String {
    guard let start else { return "–" }
    let finish = end ?? Date()
    let seconds = max(0, Int(finish.timeIntervalSince(start)))
    let minutes = seconds / 60
    return "\(minutes)m \(seconds % 60)s"
}
