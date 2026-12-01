import UIKit

// PG-032: an alert shown with showDetailViewController(_:sender:) is a dialog
final class DetailAlertController: UIViewController {
  func fail() {
    let alertController = UIAlertController(title: "Failed", message: nil, preferredStyle: .alert)
    showDetailViewController(alertController, sender: nil)
  }
}
