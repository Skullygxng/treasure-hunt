//
//  Treasure_HuntApp.swift
//  Treasure Hunt
//

import SwiftUI

@main
struct Treasure_HuntApp: App {
    @StateObject private var store = HuntStore()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environmentObject(store)
        }
    }
}
