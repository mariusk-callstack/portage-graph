import Combine
import SwiftUI
import UIKit

// Def-use value flow (PG-030): the shown controller reaches the push / present as a closure parameter of a signal
// observer, through a view model's protocol-typed outputs, element operators and a factory handed to its initializer.
protocol DefUseOutputs {
  var showScreen: AnyPublisher<UIViewController, Never> { get }
  var showError: AnyPublisher<UIAlertController, Never> { get }
  var tabs: AnyPublisher<[Int], Never> { get }
}
protocol DefUseViewModelType { var outputs: DefUseOutputs { get } }

final class DefUseViewModel: DefUseViewModelType, DefUseOutputs {
  var outputs: DefUseOutputs { return self }
  let showScreen: AnyPublisher<UIViewController, Never>
  let showError: AnyPublisher<UIAlertController, Never>
  let tabs: AnyPublisher<[Int], Never>
  private let tapped = PassthroughSubject<Int, Never>()
  init(_ factory: @escaping (Int) -> UIViewController?) {
    showScreen = tapped.filter { $0 >= 0 }.compactMap(factory).eraseToAnyPublisher()
    showError = tapped.filter { $0 < 0 }.map { _ in makeDefUseAlert() }.eraseToAnyPublisher()
    tabs = tapped.map { [$0] }.eraseToAnyPublisher()
  }
}
private func makeDefUseAlert() -> UIAlertController { UIAlertController(title: nil, message: nil, preferredStyle: .alert) }

final class DefUseListController: UITabBarController {
  private let viewModel: DefUseViewModelType = DefUseViewModel(DefUseListController.screen(for:))
  private var bag = Set<AnyCancellable>()
  override func viewDidLoad() {
    super.viewDidLoad()
    viewModel.outputs.showScreen
      .receive(on: DispatchQueue.main)
      .sink { [weak self] vc in self?.navigationController?.pushViewController(vc, animated: true) }
      .store(in: &bag)
    viewModel.outputs.showError
      .sink { [weak self] in self?.present($0, animated: true) }
      .store(in: &bag)
    viewModel.outputs.tabs
      .map { $0.compactMap { DefUseListController.tab(for: $0) } }
      .map { $0.map(UINavigationController.init(rootViewController:)) }
      .sink { [weak self] in self?.setViewControllers($0, animated: false) }
      .store(in: &bag)
  }
  static func screen(for row: Int) -> UIViewController? {
    switch row {
    case 0: return DefUseDetailController()
    case 1: return UIHostingController(rootView: DefUseAboutView())
    default: return nil
    }
  }
  static func tab(for row: Int) -> UIViewController? { row == 0 ? DefUseFeedController() : DefUseInboxController() }
}

// a ternary inside a navigation controller; a tuple element and a closure handed to a project helper say nothing
final class DefUseOtherController: UIViewController {
  var pair = PassthroughSubject<(UIViewController, Int), Never>()
  func open(_ compact: Bool) {
    let nav = UINavigationController(rootViewController: compact ? DefUseDetailController() : DefUseWideController())
    present(nav, animated: true)
    _ = pair.sink { vc, _ in self.present(vc, animated: true) }
    withController { vc in self.navigationController?.pushViewController(vc, animated: true) }
  }
  func withController(_ body: (UIViewController) -> Void) {}
}

final class DefUseDetailController: UIViewController {}
final class DefUseWideController: UIViewController {}
final class DefUseFeedController: UIViewController {}
final class DefUseInboxController: UIViewController {}
struct DefUseAboutView: View { var body: some View { Text("About") } }

// PG-035: tabs written as an array of navigation controllers: one root edge per wrapped root
final class DefUseTabsController: UITabBarController {
  override func viewDidLoad() {
    super.viewDidLoad()
    viewControllers = [
      UINavigationController(rootViewController: DefUseFeedController()),
      DefUseNavController(rootViewController: DefUseInboxController()),
    ]
  }
}
final class DefUseNavController: UINavigationController {}
