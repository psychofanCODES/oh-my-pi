import AppKit
import SwiftUI

@main
struct OMPWatcherMenuBarApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        Settings {
            EmptyView()
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private let store = WatcherStore()
    private var statusItem: NSStatusItem?
    private var popover = NSPopover()
    private var floatingPanel: NSPanel?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        let hosting = NSHostingController(rootView: WatcherView(store: store))
        popover.contentViewController = hosting
        popover.behavior = .transient
        popover.delegate = self

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            button.image = renderPiVoiceIcon(status: store.colorStatus, muted: store.isMuted, wavePhase: store.wavePhase)
            button.imagePosition = .imageOnly
            button.action = #selector(togglePopover)
            button.target = self
            button.toolTip = "OMP Voice & AI Watcher"
        }
        self.statusItem = item

        store.onIconUpdate = { [weak self] status, muted, phase in
            self?.statusItem?.button?.image = self?.renderPiVoiceIcon(status: status, muted: muted, wavePhase: phase)
        }
        store.onTogglePin = { [weak self] pinned in
            self?.setFloatingPanelVisible(pinned)
        }
        store.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        store.stop()
    }

    @objc private func togglePopover() {
        if store.isPinned {
            setFloatingPanelVisible(true)
            return
        }
        guard let button = statusItem?.button else { return }
        if popover.isShown {
            popover.performClose(nil)
            store.setUiVisible(false)
        } else {
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            store.setUiVisible(true)
        }
    }

    func popoverDidClose(_ notification: Notification) {
        if !store.isPinned {
            store.setUiVisible(false)
        }
    }

    private func setFloatingPanelVisible(_ visible: Bool) {
        if visible {
            if popover.isShown {
                popover.performClose(nil)
            }
            if floatingPanel == nil {
                let panel = NSPanel(
                    contentRect: NSRect(x: 0, y: 0, width: 376, height: 470),
                    styleMask: [.titled, .closable, .nonactivatingPanel, .utilityWindow],
                    backing: .buffered,
                    defer: false
                )
                panel.title = "OMP Voice & AI"
                panel.isFloatingPanel = true
                panel.level = .floating
                panel.hidesOnDeactivate = false
                panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
                panel.contentViewController = NSHostingController(rootView: WatcherView(store: store))
                panel.delegate = self
                panel.center()
                self.floatingPanel = panel
            }
            floatingPanel?.orderFrontRegardless()
            store.setUiVisible(true)
        } else {
            floatingPanel?.orderOut(nil)
            store.setUiVisible(popover.isShown)
        }
    }

    private func renderPiVoiceIcon(status: WatcherColorStatus, muted: Bool, wavePhase: Int) -> NSImage {
        let size = NSSize(width: 30, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            // Left: warm, rounded serif π mark inspired by Pi Voice (adapts automatically to light/dark menu bar).
            let piColor = NSColor.labelColor
            piColor.setStroke()

            let topBar = NSBezierPath()
            topBar.lineWidth = 2.0
            topBar.lineCapStyle = .round
            topBar.lineJoinStyle = .round
            topBar.move(to: NSPoint(x: 2.0, y: 12.2))
            topBar.curve(
                to: NSPoint(x: 13.4, y: 13.6),
                controlPoint1: NSPoint(x: 4.5, y: 14.3),
                controlPoint2: NSPoint(x: 9.8, y: 13.4)
            )
            topBar.stroke()

            let leftStem = NSBezierPath()
            leftStem.lineWidth = 2.0
            leftStem.lineCapStyle = .round
            leftStem.lineJoinStyle = .round
            leftStem.move(to: NSPoint(x: 5.5, y: 13.3))
            leftStem.curve(
                to: NSPoint(x: 4.2, y: 4.7),
                controlPoint1: NSPoint(x: 5.4, y: 9.8),
                controlPoint2: NSPoint(x: 4.9, y: 6.4)
            )
            leftStem.line(to: NSPoint(x: 3.1, y: 4.2))
            leftStem.stroke()

            let rightStem = NSBezierPath()
            rightStem.lineWidth = 2.0
            rightStem.lineCapStyle = .round
            rightStem.lineJoinStyle = .round
            rightStem.move(to: NSPoint(x: 10.1, y: 13.4))
            rightStem.curve(
                to: NSPoint(x: 10.0, y: 6.2),
                controlPoint1: NSPoint(x: 9.9, y: 10.5),
                controlPoint2: NSPoint(x: 9.6, y: 7.9)
            )
            rightStem.curve(
                to: NSPoint(x: 13.0, y: 5.6),
                controlPoint1: NSPoint(x: 10.4, y: 4.3),
                controlPoint2: NSPoint(x: 12.2, y: 4.5)
            )
            rightStem.stroke()

            // Right: 3 rounded voice equalizer bars carrying live status color.
            let barColor: NSColor
            let barHeights: [CGFloat]
            switch status {
            case .off:
                barColor = .systemGray
                barHeights = [4.0, 6.5, 4.0]
            case .error:
                barColor = .systemRed
                barHeights = [8.5, 8.5, 8.5]
            case .warn:
                barColor = .systemYellow
                barHeights = [6.0, 9.5, 6.0]
            case .ready:
                barColor = .systemGreen
                barHeights = [7.0, 12.0, 8.5]
            case .speaking:
                barColor = NSColor(calibratedRed: 0.54, green: 0.71, blue: 0.98, alpha: 1.0)
                switch wavePhase % 3 {
                case 1: barHeights = [12.0, 8.5, 13.0]
                case 2: barHeights = [9.5, 13.0, 6.5]
                default: barHeights = [7.5, 13.5, 9.5]
                }
            }

            let barWidth: CGFloat = 2.4
            let barXs: [CGFloat] = [16.6, 20.6, 24.6]
            let midY: CGFloat = 9.0
            barColor.setFill()
            for (idx, x) in barXs.enumerated() {
                let h = barHeights[idx]
                let rect = NSRect(x: x, y: midY - h / 2.0, width: barWidth, height: h)
                NSBezierPath(roundedRect: rect, xRadius: barWidth / 2.0, yRadius: barWidth / 2.0).fill()
            }

            if muted {
                let slash = NSBezierPath()
                slash.lineWidth = 1.6
                slash.lineCapStyle = .round
                slash.move(to: NSPoint(x: 16.0, y: 3.6))
                slash.line(to: NSPoint(x: 27.8, y: 14.4))
                piColor.setStroke()
                slash.stroke()
            }
            return true
        }
        image.isTemplate = false
        return image
    }
}

extension AppDelegate: NSWindowDelegate {
    func windowWillClose(_ notification: Notification) {
        if (notification.object as? NSPanel) === floatingPanel {
            store.isPinned = false
            store.setUiVisible(popover.isShown)
        }
    }
}
