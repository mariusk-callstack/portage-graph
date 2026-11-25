import UIKit

// the presented value is only typed UIViewController
final class FlowHomeController: UIViewController {
  func open(_ kind: Int) {
    let vc: UIViewController
    if kind == 0 { vc = FirstFlowController() } else { vc = SecondFlowController() }
    present(vc, animated: true)
  }
  func openMade() { navigationController?.pushViewController(makeScreen(), animated: true) }
  func makeScreen() -> UIViewController {
    let screen = MadeFlowController()
    return screen
  }
  // two variables with one name: the push sees the second
  func shadow(_ cell: FlowCell) {
    if let vc = cell.content as? CardFlowController { vc.view.alpha = 1; return }
    if let vc = makeOther() { navigationController?.pushViewController(vc, animated: true) }
  }
  func makeOther() -> UIViewController? { return OtherFlowController() }
}
final class FlowCell { var content: UIViewController? }
final class FirstFlowController: UIViewController {}
final class SecondFlowController: UIViewController {}
final class MadeFlowController: UIViewController {}
final class CardFlowController: UIViewController {}
final class OtherFlowController: UIViewController {}

final class ShadowAlphaController: UIViewController {}
final class ShadowBetaController: UIViewController {}
final class ShadowGammaController: UIViewController {}
// the same local name in sibling scopes, and a property of that name used outside them
final class ShadowHostController: UIViewController {
  let vc = ShadowGammaController()
  override func viewDidLoad() { super.viewDidLoad() }
  func open(_ first: Bool) {
    if first {
      let vc = ShadowAlphaController()
      navigationController?.pushViewController(vc, animated: true)
    } else {
      let vc = ShadowBetaController()
      present(vc, animated: true)
    }
    addChild(vc)
  }
}
