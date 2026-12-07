import SwiftUI
import UIKit

// storyboard segues triggered from code: the identifier names a segue of the calling class's scene
final class InboxListController: UIViewController {
  func openMessage() { performSegue(withIdentifier: "showMessage", sender: self) }
  func compose() { performSegue(withIdentifier: "compose", sender: nil) }      // destination is a navigation controller: its root
  func goBack() { performSegue(withIdentifier: "backToStart", sender: nil) }   // unwind: no destination
  func unknown() { performSegue(withIdentifier: "missing", sender: nil) }
  // the identifier passed through a helper's parameter: the helper's callers name the segue
  func showTip() { presentTip(segueIdentifier: "compose"); presentTip(segueIdentifier: "showTip") }
  fileprivate func presentTip(segueIdentifier: String) { performSegue(withIdentifier: segueIdentifier, sender: self) }
}
final class MessageController: UIViewController {}
final class ComposeController: UIViewController {}

// value links are paired with the navigationDestination(for:) that registers their type
struct Album: Hashable { let id: Int }
struct AlbumList: View {
  let albums: [Album]
  var body: some View {
    NavigationStack {
      List(albums, id: \.id) { album in
        NavigationLink(value: Album(id: album.id)) { Text("Open") }
      }
      .navigationDestination(for: Album.self) { album in AlbumDetail(album: album) }
    }
  }
}
struct AlbumDetail: View {
  let album: Album
  var body: some View { Text("Album") }
}

// a stack's `destination:` closure builds pushed screens, not the root
struct FlowRoot: View {
  @State var path: [Int] = []
  var body: some View {
    NavigationStack(path: $path) {
      FlowStart()
    } destination: { step in
      FlowStep()
    }
  }
}
struct FlowStart: View { var body: some View { Text("start") } }
struct FlowStep: View { var body: some View { Text("step") } }

// a route enum: each link reaches only the view built under its own case
enum ShopRoute: Hashable { case cart, product(id: Int), help }
struct ShopHome: View {
  var body: some View {
    NavigationStack {
      VStack {
        NavigationLink(value: ShopRoute.cart) { Text("Cart") }
        NavigationLink(value: ShopRoute.product(id: 1)) { Text("Product") }
      }
      .navigationDestination(for: ShopRoute.self) { route in
        switch route {
        case .cart: CartScreen()
        case .product(let id): ProductScreen(id: id)
        case .help: HelpScreen()
        }
      }
    }
  }
}
struct CartScreen: View { var body: some View { Text("cart") } }
struct ProductScreen: View { let id: Int; var body: some View { Text("p") } }
struct HelpScreen: View { var body: some View { Text("help") } }
