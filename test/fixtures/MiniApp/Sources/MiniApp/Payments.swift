import Foundation
import Stripe
import UIKit

// third-party delegate: external protocol, a non-Apple SDK import, and a delegate-style method
final class CheckoutController: UIViewController {}

extension CheckoutController: STPApplePayContextDelegate {
  func applePayContext(_ context: STPApplePayContext, didCompleteWith status: Int) {}
}

// a project-defined delegate protocol is not an external delegate
protocol ReceiptCellDelegate: AnyObject { func didTapReceipt() }
final class ReceiptList: ReceiptCellDelegate { func didTapReceipt() {} }
