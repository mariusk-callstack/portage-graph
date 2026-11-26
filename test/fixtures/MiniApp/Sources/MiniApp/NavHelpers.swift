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

// UI events and notifications
extension Notification.Name { static let didSaveProfile = Notification.Name("didSaveProfile") }
final class EventsViewController: UIViewController {
  let saveButton = UIButton()
  override func viewDidLoad() {
    super.viewDidLoad()
    saveButton.addTarget(self, action: #selector(save), for: .touchUpInside)
    navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Done", style: .done, target: self, action: #selector(done))
    NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: .didSaveProfile, object: nil)
  }
  @objc func save() { NotificationCenter.default.post(name: .didSaveProfile, object: nil) }
  @objc func done() {}
  @objc func refresh() {}
  @IBAction func cancel(_ sender: UIButton) {}
}
public struct EventsView: View {
  public var body: some View { Button("Save", action: save) }
  func save() {}
}

extension Notification.Name { static let profileReset = Notification.Name("profile.reset") }
enum Events { static let refreshed = Notification.Name("events.refreshed") }
extension EventsViewController {
  @IBAction func share(_ sender: UIButton) {}
  @IBAction func archive(_ sender: Any) {}
  func announce() {
    let name = Notification.Name("events.local")
    NotificationCenter.default.post(name: name, object: nil)
    NotificationCenter.default.post(name: Events.refreshed, object: nil)
    NotificationCenter.default.post(name: .profileReset, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: Notification.Name("profile.reset"), object: nil)
  }
  func forward(_ name: Notification.Name) { NotificationCenter.default.post(name: name, object: nil) }
}

enum AppConstants { enum Notifications { static let playbackProgress = NSNotification.Name(rawValue: "SJPlaybackProg") } }
final class ExpiryWatcher {
  static let expiryDidChange = Notification.Name("AppExpiryDidChange")
  func emit() {
    NotificationCenter.default.post(name: AppConstants.Notifications.playbackProgress, object: nil)
    NotificationCenter.default.post(name: Self.expiryDidChange, object: nil)
  }
}
enum PlayerEvents: String { case replay }
extension ExpiryWatcher {
  func replay() {
    NotificationCenter.default.post(name: NSNotification.Name(
      rawValue: PlayerEvents.replay.rawValue
    ), object: nil)
  }
}
