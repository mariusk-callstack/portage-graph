import UIKit

// Navigation the graph has to follow through code: helpers that present on behalf of a caller, values returned by
// closures or stored closures, optional bindings of properties, parameters of nested functions.
final class HelperTargetViewController: UIViewController {
  func present(from presenter: UIViewController) { presenter.present(self, animated: true) }
}
final class ActivityModal: UIViewController {
  static func present(fromViewController: UIViewController, title: String?) { show(fromViewController: fromViewController) }
  private static func show(fromViewController: UIViewController) { let vc = ActivityModal(); vc.present(from: fromViewController) }
  private func present(from viewController: UIViewController) { viewController.present(self, animated: false) }
}
final class Database { func read<T>(_ block: (Int) -> T) -> T { block(0) } }
final class LoadedViewController: UIViewController { static func load(tx: Int) -> LoadedViewController { LoadedViewController() } }
final class HelperDetailViewController: UIViewController {}
final class CachedViewController: UIViewController {}
final class NestedViewController: UIViewController {}
final class HelperHostViewController: UIViewController {
  let database = Database()
  let makeDetail: () -> HelperDetailViewController = { HelperDetailViewController() }
  var cached: CachedViewController?
  func openHelper() {
    let target = HelperTargetViewController()
    target.present(from: self)
  }
  func openActivity() { ActivityModal.present(fromViewController: self, title: nil) }
  func openLoaded() {
    let vc = database.read { tx in LoadedViewController.load(tx: tx) }
    navigationController?.pushViewController(vc, animated: true)
  }
  func openMadeDetail() {
    let vc = makeDetail()
    navigationController?.pushViewController(vc, animated: true)
  }
  func openCached() {
    if let existing = self.cached { present(existing, animated: true) }
  }
  func openNested() {
    func show(_ next: NestedViewController) { navigationController?.pushViewController(next, animated: true) }
    show(NestedViewController())
  }
}

// Overloads: one name and argument labels, different parameter types, are two members.
final class ValueFormatter {
  func format(_ value: Int) -> String { String(value) }
  func format(_ value: String) -> String { value }
}
