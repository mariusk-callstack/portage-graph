import Foundation

// PG-082: a VIP presenter does presentation work (formats results for its view): not a service.
final class InvoiceFormatterCache {}
final class InvoiceTotals {}
protocol InvoiceDisplayLogic: AnyObject { func display(_ text: String) }
final class InvoicePresenter {
  weak var view: InvoiceDisplayLogic?
  let cache = InvoiceFormatterCache()
  func present(_ totals: InvoiceTotals) { view?.display("\(totals)") }
}
final class InvoiceInteractor {
  let presenter = InvoicePresenter()
  func load() { presenter.present(InvoiceTotals()) }
}

// PG-083: a type nested through an extension is reached through its enclosing type.
final class SocketHub {
  func connect() throws { throw Closed() }
}
extension SocketHub {
  struct Closed: Error {}
}
