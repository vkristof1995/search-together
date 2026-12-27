// swift-tools-version: 6.0
import PackageDescription

// Everything that can be tested without a phone: covered ground, the walk queue, server calls, live updates.
let package = Package(
    name: "SearchCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "SearchCore", targets: ["SearchCore"])],
    targets: [
        .target(name: "SearchCore"),
        .testTarget(name: "SearchCoreTests", dependencies: ["SearchCore"]),
    ]
)
