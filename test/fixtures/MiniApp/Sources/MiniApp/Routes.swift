import MessageUI
import UIKit

// navigation patterns ported from the earlier implementation's flow analysis
final class SettingsScreenController: UIViewController {
  // an Apple system screen is an external target
  func contactSupport() {
    let mail = MFMailComposeViewController()
    present(mail, animated: true)
  }
  // a free maker function that returns a static factory's result
  func openThread() {
    let vc = threadViewController(id: 1)
    let nav = UINavigationController(rootViewController: vc)
    present(nav, animated: true)
  }
  // storyboard instantiation narrowed by `guard let … as?`
  func openSearch() {
    guard let vc = storyboard?.instantiateViewController(withIdentifier: "Search"),
          let search = vc as? SearchScreenController else { return }
    navigationController?.pushViewController(search, animated: true)
  }
  // a helper that presents its parameter: the caller's argument is the target
  func openAbout() { showModally(AboutScreenController(), animated: true) }
  func showModally(_ controller: UIViewController, animated: Bool = true) { present(controller, animated: animated) }
}

final class ThreadScreenController: UIViewController {
  static func configured(id: Int) -> ThreadScreenController { ThreadScreenController() }
}
final class SearchScreenController: UIViewController {}
final class AboutScreenController: UIViewController {}

func threadViewController(id: Int) -> UIViewController {
  return ThreadScreenController.configured(id: id)
}
