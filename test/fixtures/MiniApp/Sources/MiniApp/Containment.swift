import UIKit

// facets and counter-evidence: a controller whose view is placed in another is not a screen
final class PanelHostController: UIViewController {
  func install() {
    let panel = SidePanelController()
    view.addSubview(panel.view)
  }
  func openHelp() { present(HelpPageController(), animated: true) }
}
final class SidePanelController: UIViewController {}
final class HelpPageController: UIViewController {}
