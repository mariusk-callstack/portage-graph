import SwiftUI
import Observation

// A router holding route values: the screens are built where the values are registered, the code that opens them
// only sets or pushes a value.
enum PushRoute: Hashable {
  case profile(id: String)
  case history
  case unknownPage
}

enum ModalRoute: Identifiable {
  case compose
  case editProfile(name: String)
  var id: String { "\(self)" }
}

@Observable final class RouteState {
  var path: [PushRoute] = []
  var modal: ModalRoute?
  func navigate(to: PushRoute) { path.append(to) }
}

struct RouteProfileView: View { var body: some View { Text("profile") } }
struct RouteHistoryView: View { var body: some View { Text("history") } }
struct RouteComposeView: View { var body: some View { Text("compose") } }
struct RouteEditProfileView: View { var body: some View { Text("edit") } }

extension View {
  func withRouteDestinations() -> some View {
    navigationDestination(for: PushRoute.self) { route in
      switch route {
      case .profile:
        RouteProfileView()
      case .history:
        RouteHistoryView()
      case .unknownPage:
        EmptyView()
      }
    }
  }

  func withRouteSheets(modal: Binding<ModalRoute?>) -> some View {
    sheet(item: modal) { route in
      switch route {
      case .compose:
        RouteComposeView()
      case .editProfile:
        RouteEditProfileView()
      }
    }
  }
}

struct RouteHostView: View {
  @State private var state = RouteState()
  var body: some View {
    NavigationStack(path: $state.path) {
      RouteMenuView(state: state)
        .withRouteDestinations()
    }
    .withRouteSheets(modal: $state.modal)
  }
}

struct RouteMenuView: View {
  var state: RouteState
  var body: some View {
    VStack {
      Button("profile") { state.navigate(to: .profile(id: "1")) }
      Button("compose") { state.modal = .compose }
      Button("unknown") { state.navigate(to: .unknownPage) }
    }
  }
}

struct RouteHistoryLinkView: View {
  var state: RouteState
  var body: some View {
    Button("history") { state.path.append(.history) }
  }
}
