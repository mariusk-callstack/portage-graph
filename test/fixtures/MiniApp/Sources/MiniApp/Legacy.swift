import UIKit

final class LegacyListViewController: UIViewController {
  func showDetail() {
    let vc = LegacyDetailViewController.make(title: "x")
    navigationController?.pushViewController(vc, animated: true)
  }
  func confirm() {
    let alert = UIAlertController(title: "Sure?", message: nil, preferredStyle: .alert)
    present(alert, animated: true)
  }
}

final class LegacyDetailViewController: UIViewController {
  static func make(title: String) -> LegacyDetailViewController { LegacyDetailViewController() }
}

final class AppCoordinator {
  let navigationController = UINavigationController()
  func start() { navigationController.setViewControllers([LegacyListViewController()], animated: false) }
}
