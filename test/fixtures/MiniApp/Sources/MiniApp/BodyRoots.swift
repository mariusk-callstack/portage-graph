import SwiftUI
import UIKit

// A tab that owns its navigation stack: a stack navigator (from its body's root call).
struct InboxStackList: View {
  var body: some View { Text("inbox") }
}

struct InboxStackTab: View {
  var body: some View {
    NavigationStack {
      InboxStackList()
    }
  }
}

struct InboxTabsView: View {
  var body: some View {
    TabView {
      InboxStackTab().tabItem { Text("inbox") }
      Text("other").tabItem { Text("other") }
    }
  }
}

// A paged TabView is a pager inside its parent, not a tab container.
struct TipsPager: View {
  var body: some View {
    TabView {
      Text("one")
      Text("two")
    }
    .tabViewStyle(.page)
  }
}

struct TipsHostView: View {
  var body: some View {
    VStack { TipsPager() }
  }
}

// A thin wrapper's single child is the screen it shows.
struct ReceiptContent: View {
  var body: some View { Text("receipt") }
}

struct ReceiptWrapper: View {
  var body: some View {
    ReceiptContent()
  }
}

struct ReceiptLauncherView: View {
  @State private var shown = false
  var body: some View {
    Button("receipt") { shown = true }
      .sheet(isPresented: $shown) { ReceiptWrapper() }
  }
}

// A hosting controller embedded in a screen (a header) does not make its root view a screen; one presented through a
// local name does.
struct FilterHeaderView: View {
  var body: some View { Text("filters") }
}

struct FilterSheetView: View {
  var body: some View { Text("sheet") }
}

final class FilterListViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let header = UIHostingController(rootView: FilterHeaderView())
    addChild(header)
    view.addSubview(header.view)
  }

  func showFilters() {
    let sheet = FilterSheetView()
    let host = UIHostingController(rootView: sheet)
    present(host, animated: true)
  }
}

final class FilterLauncherViewController: UIViewController {
  func open() {
    navigationController?.pushViewController(FilterListViewController(), animated: true)
  }
}
