import SwiftUI
import UIKit

// A tab that owns its navigation stack: a stack navigator (from its body's root call).
struct InboxStackList: View {
  var body: some View { Text("inbox") }
}

struct InboxStackTab: View {
  @State private var path = NavigationPath()
  var body: some View {
    // the path argument is not the stack's content
    NavigationStack(path: Binding(get: { path }, set: { path = $0 })) {
      InboxStackList()
    }
  }
}

// A tab whose stack content is written inline is the screen; the stack hosts no other screen.
struct OutboxInlineTab: View {
  var body: some View {
    NavigationStack {
      CardFrame { List { Text("sent") } }
      InboxStackList()
    }
  }
}

struct InboxTabsView: View {
  var body: some View {
    TabView {
      InboxStackTab().tabItem { Text("inbox") }
      OutboxInlineTab().tabItem { Text("outbox") }
    }
  }
}

// A paged TabView is a pager inside its parent, not a tab container; with inline pages it is not a navigator at all.
struct TipPage: View {
  var body: some View { Text("tip") }
}

struct TipsPager: View {
  var body: some View {
    TabView {
      TipPage()
      TipPage()
    }
    .tabViewStyle(.page)
  }
}

struct InlinePager: View {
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
    VStack { TipsPager(); InlinePager() }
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

// Not passed on: a container generic over its content, and a view other UI reuses as a part.
struct CardFrame<Content: View>: View {
  var content: () -> Content
  var body: some View { VStack { content() } }
}

struct CardWrapper: View {
  var body: some View {
    CardFrame { Text("card") }
  }
}

struct AvatarImage: View {
  var body: some View { Text("avatar") }
}

struct AvatarWrapper: View {
  var body: some View {
    AvatarImage()
  }
}

struct ProfileHeader: View {
  var body: some View {
    HStack { AvatarImage(); Text("name") }
  }
}

struct ReceiptLauncherView: View {
  @State private var shown = false
  @State private var card = false
  @State private var avatar = false
  var body: some View {
    Button("receipt") { shown = true }
      .sheet(isPresented: $shown) { ReceiptWrapper() }
      .sheet(isPresented: $card) { CardWrapper() }
      .sheet(isPresented: $avatar) { AvatarWrapper() }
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
