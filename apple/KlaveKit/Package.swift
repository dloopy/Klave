// swift-tools-version: 6.0
// The audio core of Klave for iPhone and Mac. Plain Swift, no UI: the app links it, and
// `swift test` runs its tests on a Mac without Xcode's simulator or a signing team.
import PackageDescription

let package = Package(
    name: "KlaveKit",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [
        .library(name: "KlaveKit", targets: ["KlaveKit"]),
    ],
    targets: [
        .target(name: "KlaveKit"),
        .testTarget(name: "KlaveKitTests", dependencies: ["KlaveKit"]),
    ]
)
