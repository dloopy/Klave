import SwiftUI

@main
struct KlaveLabApp: App {
    var body: some Scene {
        WindowGroup {
            LabView()
        }
        #if os(macOS)
        .windowResizability(.contentSize)
        #endif
    }
}
