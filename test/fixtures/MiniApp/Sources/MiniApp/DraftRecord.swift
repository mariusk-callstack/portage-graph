import Foundation
import UIKit

final class DraftRecord: NSObject {}

final class Loader {
  func load(_ name: String) -> AnyClass? {
    let logo = UIImage(named: "Brand/Logo")
    _ = logo
    _ = NSLocalizedString("feed.title", comment: "")
    _ = UIImage(named: "Missing")
    _ = NSClassFromString("MiniApp.DraftRecord")
    return NSClassFromString(name)
  }
}
