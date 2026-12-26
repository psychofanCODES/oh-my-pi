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
    private var liveBubblePanel: NSPanel?

    private let bubbleOriginXKey = "OMPWatcher.liveBubbleOriginX"
    private let bubbleOriginYKey = "OMPWatcher.liveBubbleOriginY"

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
        store.onBubbleVisibilityChange = { [weak self] visible in
            self?.setLiveBubbleVisible(visible)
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
                    contentRect: NSRect(x: 0, y: 0, width: 392, height: 610),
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

    private func setLiveBubbleVisible(_ visible: Bool) {
        if visible {
            if liveBubblePanel == nil {
                let contentView = LiveSubtitleBubbleView(store: store)
                let hosting = NSHostingController(rootView: contentView)
                hosting.view.wantsLayer = true
                hosting.view.layer?.backgroundColor = NSColor.clear.cgColor

                let panel = NSPanel(
                    contentRect: NSRect(x: 0, y: 0, width: 440, height: 74),
                    styleMask: [.borderless, .nonactivatingPanel],
                    backing: .buffered,
                    defer: false
                )
                panel.isFloatingPanel = true
                panel.level = .floating
                panel.hidesOnDeactivate = false
                panel.isOpaque = false
                panel.backgroundColor = .clear
                panel.hasShadow = true
                panel.alphaValue = 0.70
                panel.isMovableByWindowBackground = true
                panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
                panel.contentViewController = hosting
                panel.delegate = self

                let defaults = UserDefaults.standard
                if defaults.object(forKey: bubbleOriginXKey) != nil && defaults.object(forKey: bubbleOriginYKey) != nil {
                    panel.setFrameOrigin(NSPoint(
                        x: defaults.double(forKey: bubbleOriginXKey),
                        y: defaults.double(forKey: bubbleOriginYKey)
                    ))
                } else if let screen = NSScreen.main?.visibleFrame {
                    let x = screen.midX - 220
                    let y = screen.minY + 34
                    panel.setFrameOrigin(NSPoint(x: x, y: y))
                }
                self.liveBubblePanel = panel
            }
            liveBubblePanel?.orderFrontRegardless()
        } else {
            liveBubblePanel?.orderOut(nil)
        }
    }

    func windowDidMove(_ notification: Notification) {
        guard let panel = notification.object as? NSPanel, panel === liveBubblePanel else { return }
        let defaults = UserDefaults.standard
        defaults.set(Double(panel.frame.origin.x), forKey: bubbleOriginXKey)
        defaults.set(Double(panel.frame.origin.y), forKey: bubbleOriginYKey)
    }

    private func renderPiVoiceIcon(status: WatcherColorStatus, muted: Bool, wavePhase: Int) -> NSImage {
        // Fixed 30x18 canvas prevents menu-bar jitter when speaking waves appear/disappear.
        let size = NSSize(width: 30, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            let pulseAlpha: CGFloat
            switch status {
            case .paraphrasing:
                // Distinct smooth pulse while LFM3 summarizes/paraphrases thinking.
                pulseAlpha = (wavePhase % 3 == 0) ? 1.0 : (wavePhase % 3 == 1 ? 0.68 : 0.44)
            case .warn:
                // Gentle pulse if actively loading.
                pulseAlpha = (wavePhase % 3 == 0) ? 1.0 : 0.72
            default:
                pulseAlpha = 1.0
            }

            let baseColor: NSColor
            switch status {
            case .off:
                baseColor = NSColor(calibratedWhite: 0.56, alpha: 0.90)
            case .error:
                baseColor = NSColor(calibratedRed: 0.96, green: 0.28, blue: 0.26, alpha: 1.0)
            case .warn:
                baseColor = NSColor(calibratedRed: 0.96, green: 0.74, blue: 0.12, alpha: pulseAlpha)
            case .ready:
                baseColor = NSColor(calibratedRed: 0.20, green: 0.80, blue: 0.36, alpha: 1.0)
            case .paraphrasing:
                // Distinct indigo/periwinkle blue for thinking paraphrasing (no sound waves).
                baseColor = NSColor(calibratedRed: 0.52, green: 0.56, blue: 1.00, alpha: pulseAlpha)
            case .speaking:
                // Bright sky blue for active spoken output (shows ))) speaker waves).
                baseColor = NSColor(calibratedRed: 0.24, green: 0.64, blue: 1.00, alpha: 1.0)
            }

            // Center π when quiet; shift left cleanly when ))) sound waves appear during speaking.
            let showWaves = (status == .speaking && !muted)
            let xOffset: CGFloat = showWaves ? 0.0 : 6.8

            baseColor.setStroke()

            let topBar = NSBezierPath()
            topBar.lineWidth = 2.15
            topBar.lineCapStyle = .round
            topBar.lineJoinStyle = .round
            topBar.move(to: NSPoint(x: 1.8 + xOffset, y: 12.2))
            topBar.curve(
                to: NSPoint(x: 13.4 + xOffset, y: 13.6),
                controlPoint1: NSPoint(x: 4.5 + xOffset, y: 14.3),
                controlPoint2: NSPoint(x: 9.8 + xOffset, y: 13.4)
            )
            topBar.stroke()

            let leftStem = NSBezierPath()
            leftStem.lineWidth = 2.15
            leftStem.lineCapStyle = .round
            leftStem.lineJoinStyle = .round
            leftStem.move(to: NSPoint(x: 5.4 + xOffset, y: 13.3))
            leftStem.curve(
                to: NSPoint(x: 4.1 + xOffset, y: 4.7),
                controlPoint1: NSPoint(x: 5.3 + xOffset, y: 9.8),
                controlPoint2: NSPoint(x: 4.8 + xOffset, y: 6.4)
            )
            leftStem.line(to: NSPoint(x: 3.0 + xOffset, y: 4.2))
            leftStem.stroke()

            let rightStem = NSBezierPath()
            rightStem.lineWidth = 2.15
            rightStem.lineCapStyle = .round
            rightStem.lineJoinStyle = .round
            rightStem.move(to: NSPoint(x: 10.0 + xOffset, y: 13.4))
            rightStem.curve(
                to: NSPoint(x: 9.9 + xOffset, y: 6.2),
                controlPoint1: NSPoint(x: 9.8 + xOffset, y: 10.5),
                controlPoint2: NSPoint(x: 9.5 + xOffset, y: 7.9)
            )
            rightStem.curve(
                to: NSPoint(x: 12.9 + xOffset, y: 5.6),
                controlPoint1: NSPoint(x: 10.3 + xOffset, y: 4.3),
                controlPoint2: NSPoint(x: 12.1 + xOffset, y: 4.5)
            )
            rightStem.stroke()

            if showWaves {
                // Show sideways curved ))) waves ONLY while actively speaking.
                let waveCenter = NSPoint(x: 13.8, y: 9.0)
                let radii: [CGFloat] = [4.4, 7.8, 11.2]
                for (idx, radius) in radii.enumerated() {
                    let alpha: CGFloat = (idx == wavePhase % 3) ? 1.0 : (idx == (wavePhase + 1) % 3 ? 0.68 : 0.36)
                    baseColor.withAlphaComponent(alpha).setStroke()
                    let arc = NSBezierPath()
                    arc.lineWidth = 1.9
                    arc.lineCapStyle = .round
                    arc.appendArc(
                        withCenter: waveCenter,
                        radius: radius,
                        startAngle: -40.0,
                        endAngle: 40.0,
                        clockwise: false
                    )
                    arc.stroke()
                }
            }

            if muted {
                let slash = NSBezierPath()
                slash.lineWidth = 1.85
                slash.lineCapStyle = .round
                slash.move(to: NSPoint(x: 2.2 + xOffset, y: 3.4))
                slash.line(to: NSPoint(x: 14.0 + xOffset, y: 14.6))
                baseColor.setStroke()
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
