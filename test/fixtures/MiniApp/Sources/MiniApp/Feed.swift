import SwiftUI

struct FeedView: View {
  @State private var model = FeedViewModel()
  @State private var composing = false
  var body: some View {
    NavigationStack {
      List(model.items) { item in
        NavigationLink(destination: DetailView(item: item)) {
          RowView(item: item)
        }
      }
      .toolbar { Button("New") { composing = true } }
      .sheet(isPresented: $composing) { ComposeView() }
      .task { await model.load() }
    }
  }
}

struct RowView: View {
  let item: Item
  var body: some View { Text(item.title) }
}

struct DetailView: View {
  let item: Item
  @Environment(SessionStore.self) private var session
  var body: some View { Text(item.title) }
}

struct ComposeView: View {
  var body: some View { Text("Compose") }
}

struct SettingsView: View {
  @Environment(SessionStore.self) private var session
  var body: some View { Text(session.userName) }
}

@Observable
final class FeedViewModel {
  var items: [Item] = []
  private let api: APIClient
  init(api: APIClient = APIClient()) { self.api = api }
  func load() async { items = (try? await api.fetchItems()) ?? [] }
}

@Observable
final class SessionStore {
  var userName = "me"
}

extension EnvironmentValues {
  @Entry var isCompactFeed: Bool = false
}

#Preview {
  FeedView()
}
