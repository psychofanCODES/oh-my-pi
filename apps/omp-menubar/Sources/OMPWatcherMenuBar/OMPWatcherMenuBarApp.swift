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

    func popoverDidShow(_ notification: Notification) {
        // Ensure hover states fire immediately even while Terminal keeps keyboard focus.
        popover.contentViewController?.view.window?.acceptsMouseMovedEvents = true
        popover.contentViewController?.view.window?.makeFirstResponder(nil)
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
                panel.acceptsMouseMovedEvents = true
                panel.isMovableByWindowBackground = true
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
            // Whole-icon status color shared by both π and the sideways curved speaker waves.
            let iconColor: NSColor
            switch status {
            case .off:
                iconColor = NSColor(calibratedWhite: 0.56, alpha: 0.92)
            case .error:
                iconColor = NSColor(calibratedRed: 0.96, green: 0.28, blue: 0.26, alpha: 1.0)
            case .warn:
                iconColor = NSColor(calibratedRed: 0.96, green: 0.74, blue: 0.12, alpha: 1.0)
            case .ready:
                iconColor = NSColor(calibratedRed: 0.20, green: 0.80, blue: 0.36, alpha: 1.0)
            case .speaking:
                iconColor = NSColor(calibratedRed: 0.36, green: 0.64, blue: 1.00, alpha: 1.0)
            }

            iconColor.setStroke()

            // Left: warm, rounded serif π mark.
            let topBar = NSBezierPath()
            topBar.lineWidth = 2.1
            topBar.lineCapStyle = .round
            topBar.lineJoinStyle = .round
            topBar.move(to: NSPoint(x: 1.8, y: 12.2))
            topBar.curve(
                to: NSPoint(x: 13.4, y: 13.6),
                controlPoint1: NSPoint(x: 4.5, y: 14.3),
                controlPoint2: NSPoint(x: 9.8, y: 13.4)
            )
            topBar.stroke()

            let leftStem = NSBezierPath()
            leftStem.lineWidth = 2.1
            leftStem.lineCapStyle = .round
            leftStem.lineJoinStyle = .round
            leftStem.move(to: NSPoint(x: 5.4, y: 13.3))
            leftStem.curve(
                to: NSPoint(x: 4.1, y: 4.7),
                controlPoint1: NSPoint(x: 5.3, y: 9.8),
                controlPoint2: NSPoint(x: 4.8, y: 6.4)
            )
            leftStem.line(to: NSPoint(x: 3.0, y: 4.2))
            leftStem.stroke()

            let rightStem = NSBezierPath()
            rightStem.lineWidth = 2.1
            rightStem.lineCapStyle = .round
            rightStem.lineJoinStyle = .round
            rightStem.move(to: NSPoint(x: 10.0, y: 13.4))
            rightStem.curve(
                to: NSPoint(x: 9.9, y: 6.2),
                controlPoint1: NSPoint(x: 9.8, y: 10.5),
                controlPoint2: NSPoint(x: 9.5, y: 7.9)
            )
            rightStem.curve(
                to: NSPoint(x: 12.9, y: 5.6),
                controlPoint1: NSPoint(x: 10.3, y: 4.3),
                controlPoint2: NSPoint(x: 12.1, y: 4.5)
            )
            rightStem.stroke()

            // Right: sideways curved speaker sound waves (3 concentric rightward arcs).
            let waveCenter = NSPoint(x: 13.8, y: 9.0)
            let radii: [CGFloat] = [4.4, 7.8, 11.2]
            let startAngle: CGFloat = -40.0
            let endAngle: CGFloat = 40.0

            for (idx, radius) in radii.enumerated() {
                let alpha: CGFloat
                switch status {
                case .off:
                    alpha = (idx == 2) ? 0.35 : 0.90
                case .speaking:
                    // Gentle outward ripple synced to existing 300ms poll tick.
                    alpha = (idx == wavePhase % 3) ? 1.0 : (idx == (wavePhase + 1) % 3 ? 0.68 : 0.38)
                case .ready, .warn, .error:
                    alpha = 1.0
                }
                iconColor.withAlphaComponent(iconColor.alphaComponent * alpha).setStroke()
                let arc = NSBezierPath()
                arc.lineWidth = 1.9
                arc.lineCapStyle = .round
                arc.appendArc(
                    withCenter: waveCenter,
                    radius: radius,
                    startAngle: startAngle,
                    endAngle: endAngle,
                    clockwise: false
                )
                arc.stroke()
            }

            if muted {
                let slash = NSBezierPath()
                slash.lineWidth = 1.8
                slash.lineCapStyle = .round
                slash.move(to: NSPoint(x: 16.4, y: 3.4))
                slash.line(to: NSPoint(x: 27.6, y: 14.6))
                iconColor.setStroke()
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
