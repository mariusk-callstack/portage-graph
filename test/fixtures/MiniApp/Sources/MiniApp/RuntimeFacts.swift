import Foundation
import UIKit

// Objective-C runtime edges written in Swift: a notification named by an Objective-C constant, key-value observing,
// selectors performed later, and method swizzling.
final class LegacySyncListener: NSObject {
  @objc dynamic var lastSync: Date?
  var observation: NSKeyValueObservation?
  let monitor = SyncMonitor()

  func start() {
    NotificationCenter.default.addObserver(self, selector: #selector(syncFinished(_:)), name: Notification.Name(LegacySyncDidFinishNotification), object: nil)
    observation = monitor.observe(\.status, options: [.new]) { _, _ in }
    addObserver(self, forKeyPath: #keyPath(lastSync), options: .new, context: nil)
    perform(#selector(flush), with: nil, afterDelay: 0.5)
    Timer.scheduledTimer(timeInterval: 2, target: self, selector: #selector(poll(_:)), userInfo: nil, repeats: true)
    perform(NSSelectorFromString("reloadAll"))
  }
  @objc func syncFinished(_ note: Notification) { }
  @objc func flush() { }
  @objc func poll(_ timer: Timer) { }
  @objc func reloadAll() { }
}

final class SyncMonitor: NSObject {
  @objc dynamic var status: Int = 0
}

extension UIViewController {
  static func swizzleAppearance() {
    guard let original = class_getInstanceMethod(UIViewController.self, #selector(UIViewController.viewDidAppear(_:))),
          let swizzled = class_getInstanceMethod(UIViewController.self, #selector(UIViewController.tracked_viewDidAppear(_:))) else { return }
    method_exchangeImplementations(original, swizzled)
  }
  @objc func tracked_viewDidAppear(_ animated: Bool) { tracked_viewDidAppear(animated) }
}
