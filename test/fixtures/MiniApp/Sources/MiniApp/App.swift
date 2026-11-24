import SwiftUI

@main
struct MiniApp: App {
  @State private var session = SessionStore()
  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(session)
    }
  }
}

struct RootView: View {
  var body: some View {
    TabView {
      FeedView().tabItem { Label("Feed", systemImage: "list.bullet") }
      SettingsView().tabItem { Label("Settings", systemImage: "gear") }
    }
  }
}
