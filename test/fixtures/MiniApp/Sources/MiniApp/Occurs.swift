import SwiftUI
import UIKit

// How a static relationship can occur: always (whenever the enclosing code runs), may (conditional), unknown.
struct OccursView: View {
  @State var flag = false
  var body: some View {
    VStack {
      AlwaysChild()
      if flag { MaybeChild() }
      if flag {
        MaybeChildTwo()
      }
    }
  }
}
struct AlwaysChild: View { var body: some View { Text("a") } }
struct MaybeChild: View { var body: some View { Text("b") } }
struct MaybeChildTwo: View { var body: some View { Text("c") } }

final class OccursTargetViewController: UIViewController {}
final class OccursRouter {
  weak var host: UIViewController?
  func pushTarget() { host?.navigationController?.pushViewController(OccursTargetViewController(), animated: true) }
  func presentTarget() { host?.present(OccursTargetViewController(), animated: true) }
}
final class OccursHostViewController: UIViewController {
  let router = OccursRouter()
  func openPushed() { router.pushTarget() }
  func openModal() { router.presentTarget() }
}
