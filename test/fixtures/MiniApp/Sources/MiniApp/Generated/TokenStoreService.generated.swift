// swiftlint:disable all
// Generated using Sourcery 2.1.7 — https://github.com/krzysztofzablocki/Sourcery
// DO NOT EDIT
import Foundation

final class TokenStoreService {
  var token: String?
  func save(_ t: String) { token = t }
  func load() -> String? { token }
}
