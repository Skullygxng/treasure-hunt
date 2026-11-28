//
//  NewHuntView.swift
//  Treasure Hunt
//

import SwiftUI

struct NewHuntView: View {
    @EnvironmentObject private var store: HuntStore
    @Environment(\.dismiss) private var dismiss

    let onCreate: (UUID) -> Void

    @State private var name = ""
    @State private var hiderName = ""

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("Name your hunt")
                        .font(.system(size: 26, weight: .bold, design: .rounded))
                        .foregroundStyle(Palette.sand)

                    field(title: "Hunt name", prompt: "Midnight Garden", text: $name)
                    field(title: "Who is hiding?", prompt: "Your name", text: $hiderName)

                    Panel(inset: 16) {
                        HStack(alignment: .top, spacing: 12) {
                            Image(systemName: "camera.viewfinder")
                                .font(.system(size: 18))
                                .foregroundStyle(Palette.gold)
                            Text("Next you'll point the camera at each spot, write a riddle, and drop the treasure somewhere too.")
                                .font(.system(size: 13))
                                .foregroundStyle(Palette.mist)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }

                    Button("Start hiding") { create() }
                        .buttonStyle(GoldButtonStyle())
                }
                .padding(20)
                .padding(.bottom, 30)
            }
        }
        .navigationTitle("New hunt")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("Cancel") { dismiss() }
                    .foregroundStyle(Palette.mist)
            }
        }
    }

    private func field(title: String, prompt: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: title)
            TextField("", text: text, prompt: Text(prompt).foregroundStyle(Palette.mist))
                .font(.system(size: 17, weight: .medium, design: .rounded))
                .foregroundStyle(Palette.sand)
                .textInputAutocapitalization(.words)
                .padding(15)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Palette.deep))
        }
    }

    private func create() {
        let huntName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let hider = hiderName.trimmingCharacters(in: .whitespacesAndNewlines)
        let hunt = store.createHunt(name: huntName.isEmpty ? "Untitled hunt" : huntName,
                                    hiderName: hider.isEmpty ? "the hider" : hider)
        onCreate(hunt.id)
    }
}
