// swift-tools-version: 5.9
import PackageDescription
let package = Package(
  name: "MiniApp",
  platforms: [.iOS(.v17)],
  products: [.executable(name: "MiniApp", targets: ["MiniApp"])],
  targets: [.executableTarget(name: "MiniApp")]
)
