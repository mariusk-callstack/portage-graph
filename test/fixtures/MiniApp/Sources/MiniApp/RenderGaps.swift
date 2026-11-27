import SwiftUI
import UIKit

// A view modifier renders what its body(content:) adds to the view it modifies.
struct BannerHost: View {
  var body: some View { Text("x") }
}

struct BannerModifier: ViewModifier {
  func body(content: Content) -> some View {
    content
      .background {
        BannerHost()
      }
  }
}

// A hosting controller whose root view carries modifiers still hosts that view.
struct ShareRootView: View {
  var body: some View { Text("share") }
}

final class ShareHostController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let view = ShareRootView()
      .tint(.red)
      .padding()
    let child = UIHostingController(rootView: view)
    addChild(child)
  }
}

// A wrapper that places its content in a stack: the sheet presents the wrapped screen too.
struct StackSheet<Content: View>: View {
  var content: () -> Content
  init(@ViewBuilder content: @escaping () -> Content) { self.content = content }
  var body: some View {
    NavigationStack { content() }
  }
}

struct WrappedAboutView: View {
  var body: some View { Text("about") }
}

struct SheetLauncherView: View {
  @State private var shown = false
  var body: some View {
    Button("about") { shown = true }
      .sheet(isPresented: $shown) {
        StackSheet { WrappedAboutView() }
      }
  }
}
