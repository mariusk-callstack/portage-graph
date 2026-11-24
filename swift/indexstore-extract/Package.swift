// swift-tools-version: 6.0
import PackageDescription
let package = Package(
  name: "indexstore-extract",
  platforms: [.macOS(.v14)],
  dependencies: [.package(url: "https://github.com/swiftlang/indexstore-db.git", revision: "swift-6.4.2-RELEASE")],
  targets: [.executableTarget(name: "indexstore-extract", dependencies: [.product(name: "IndexStoreDB", package: "indexstore-db")])]
)
