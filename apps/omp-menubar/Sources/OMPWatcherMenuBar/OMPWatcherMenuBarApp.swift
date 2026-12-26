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
            button.image = renderStatusIcon(for: store.colorStatus)
            button.imagePosition = .imageOnly
            button.action = #selector(togglePopover)
            button.target = self
            button.toolTip = "OMP Voice & AI Watcher"
        }
        self.statusItem = item

        store.onStatusChange = { [weak self] status in
            self?.statusItem?.button?.image = self?.renderStatusIcon(for: status)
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

    private func renderStatusIcon(for status: WatcherColorStatus) -> NSImage {
        let size = NSSize(width: 28, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            let piColor = NSColor.labelColor
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 13.5, weight: .semibold),
                .foregroundColor: piColor,
            ]
            NSString(string: "π").draw(at: NSPoint(x: 2, y: 1.5), withAttributes: attrs)

            let dotColor: NSColor
            switch status {
            case .off: dotColor = .systemGray
            case .error: dotColor = .systemRed
            case .warn: dotColor = .systemYellow
            case .ready: dotColor = .systemGreen
            case .speaking: dotColor = NSColor(calibratedRed: 0.54, green: 0.71, blue: 0.98, alpha: 1.0)
            }
            let dotRect = NSRect(x: 16, y: 5, width: 8, height: 8)
            let path = NSBezierPath(ovalIn: dotRect)
            dotColor.setFill()
            path.fill()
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
