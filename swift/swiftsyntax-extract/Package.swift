// swift-tools-version: 6.0
import PackageDescription
let package = Package(
  name: "swiftsyntax-extract",
  platforms: [.macOS(.v13)],
  dependencies: [.package(url: "https://github.com/swiftlang/swift-syntax.git", exact: "603.0.2")],
  targets: [.executableTarget(name: "swiftsyntax-extract", dependencies: [
    .product(name: "SwiftSyntax", package: "swift-syntax"),
    .product(name: "SwiftParser", package: "swift-syntax"),
  ], swiftSettings: [.unsafeFlags(["-Ounchecked"])])]
)
