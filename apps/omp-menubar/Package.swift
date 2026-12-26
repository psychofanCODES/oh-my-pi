// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "OMPWatcherMenuBar",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "OMPWatcherMenuBar", targets: ["OMPWatcherMenuBar"])
    ],
    targets: [
        .executableTarget(
            name: "OMPWatcherMenuBar",
            path: "Sources/OMPWatcherMenuBar"
        )
    ]
)
