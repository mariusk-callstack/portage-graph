import SwiftUI
import UIKit

// A project hosting subclass presented with a root view built just before and modified on the way in: the view is a
// presented screen, so its own NavigationView makes it the screen, not a navigator over its content.
final class ThemeStore: ObservableObject {}
class ThemedHostController<Content: View>: UIHostingController<Content> {}

struct EditPickerView: View {
  var body: some View { Text("pick") }
}

struct EditListView: View {
  var body: some View {
    NavigationView {
      EditPickerView()
    }
  }
}

// A static factory builds the presented root view; a hosting controller kept in a property is presented later.
struct AssistPanelView: View {
  var body: some View { Text("assist") }
}

extension AssistPanelView {
  static func build(prompt: String) -> AssistPanelView { AssistPanelView() }
}

struct DiscoverPanelView: View {
  var body: some View { Text("discover") }
}

final class EditLauncherViewController: UIViewController {
  private var discoverController: UIViewController?

  func edit() {
    let list = EditListView()
    let host = ThemedHostController(rootView: list.environmentObject(ThemeStore()))
    present(host, animated: true)
  }

  func assist() {
    let host = UIHostingController(rootView: AssistPanelView.build(prompt: "hi"))
    present(host, animated: true)
  }

  func discover() {
    discoverController = UIHostingController(rootView: DiscoverPanelView())
    guard let discoverController else { return }
    presentOverlay(controller: discoverController)
  }

  func presentOverlay(controller: UIViewController) {
    present(controller, animated: false)
  }
}

// `.sheet(item:content: T.init)`: the initializer reference names the presented view.
struct IdentityRequest: Identifiable {
  let id = 1
}

struct IdentityDetailView: View {
  var body: some View { Text("detail") }
}

struct IdentitySheet: View {
  let request: IdentityRequest
  var body: some View {
    NavigationView {
      IdentityDetailView()
    }
  }
}

struct IdentityHostView: View {
  @State private var request: IdentityRequest?
  var body: some View {
    Text("identity")
      .sheet(item: $request, content: IdentitySheet.init)
  }
}

// An overlay window (raised window level) shows a toast, not a screen.
struct ToastBanner: View {
  var body: some View { Text("toast") }
}

struct ToastWindowRoot: View {
  var body: some View {
    ToastBanner()
  }
}

final class ToastOverlay {
  private var window: UIWindow?

  func attach(to scene: UIWindowScene) {
    let host = UIHostingController(rootView: ToastWindowRoot())
    let window = UIWindow(windowScene: scene)
    window.rootViewController = host
    window.windowLevel = .alert + 1
    self.window = window
  }
}

// A harness that hosts a view as a window's root (test code does this): its `show` is not UIKit's show(_:sender:).
enum ScreenHarness {
  static func show(_ view: some View) {
    let window = UIWindow()
    window.rootViewController = UIHostingController(rootView: view)
  }
}

final class HarnessUserViewController: UIViewController {
  func render() { ScreenHarness.show(IdentityDetailView()) }
}

// A sheet whose content is written inline: a button in its toolbar is a part of it, not the presented screen.
struct CloseChip: View {
  var body: some View { Text("close") }
}

struct InlineSheetHost: View {
  @State private var shown = false
  var body: some View {
    Text("open")
      .sheet(isPresented: $shown) {
        NavigationView {
          List { Text("row") }
            .toolbar { CloseChip() }
        }
      }
  }
}
