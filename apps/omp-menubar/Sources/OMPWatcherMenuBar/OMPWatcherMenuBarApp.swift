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

/// Captures hover, left-click, and right-click directly on the status-bar button
/// without showing macOS's slow plain-text tooltip.
@MainActor
private final class StatusBarTrackingView: NSView {
    var onHoverChange: ((Bool) -> Void)?
    var onLeftClick: (() -> Void)?
    var onRightClick: ((NSEvent) -> Void)?

    private var trackingArea: NSTrackingArea?

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingArea {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        onHoverChange?(true)
    }

    override func mouseExited(with event: NSEvent) {
        onHoverChange?(false)
    }

    override func mouseDown(with event: NSEvent) {
        if event.modifierFlags.contains(.control) {
            onRightClick?(event)
            return
        }
        onLeftClick?()
    }

    override func rightMouseDown(with event: NSEvent) {
        onRightClick?(event)
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private let store = WatcherStore()
    private var statusItem: NSStatusItem?
    private var trackingView: StatusBarTrackingView?
    private var popover = NSPopover()
    private var floatingPanel: NSPanel?
    private var liveBubblePanel: NSPanel?
    private var quickAccessPanel: NSPanel?

    private var iconHovered = false
    private var hudHovered = false
    private var showHoverTask: Task<Void, Never>?
    private var hideHoverTask: Task<Void, Never>?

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
            button.image = renderPiVoiceIcon(
                status: store.colorStatus,
                muted: store.isMuted,
                paused: store.isPaused,
                wavePhase: store.wavePhase
            )
            button.imagePosition = .imageOnly
            button.toolTip = nil

            let tracker = StatusBarTrackingView(frame: button.bounds)
            tracker.autoresizingMask = [.width, .height]
            tracker.onHoverChange = { [weak self] hovering in
                self?.handleIconHover(hovering)
            }
            tracker.onLeftClick = { [weak self] in
                self?.hideQuickAccessNow()
                self?.togglePopover()
            }
            tracker.onRightClick = { [weak self] event in
                self?.hideQuickAccessNow()
                self?.showContextMenu(event: event)
            }
            button.addSubview(tracker)
            self.trackingView = tracker
        }
        self.statusItem = item

        store.onIconUpdate = { [weak self] status, muted, phase in
            guard let self else { return }
            self.statusItem?.button?.image = self.renderPiVoiceIcon(
                status: status,
                muted: muted,
                paused: self.store.isPaused,
                wavePhase: phase
            )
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
        showHoverTask?.cancel()
        hideHoverTask?.cancel()
        store.stop()
    }

    // MARK: - Hover Quick-Access Bar

    private func handleIconHover(_ hovering: Bool) {
        iconHovered = hovering
        if hovering {
            hideHoverTask?.cancel()
            hideHoverTask = nil
            guard !popover.isShown else { return }
            if quickAccessPanel?.isVisible == true { return }
            showHoverTask?.cancel()
            showHoverTask = Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 160_000_000)
                guard let self, !Task.isCancelled, self.iconHovered, !self.popover.isShown else { return }
                self.showQuickAccess()
            }
        } else {
            showHoverTask?.cancel()
            showHoverTask = nil
            scheduleHideQuickAccess()
        }
    }

    private func handleHudHover(_ hovering: Bool) {
        hudHovered = hovering
        if hovering {
            hideHoverTask?.cancel()
            hideHoverTask = nil
        } else {
            scheduleHideQuickAccess()
        }
    }

    private func scheduleHideQuickAccess() {
        hideHoverTask?.cancel()
        hideHoverTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 280_000_000)
            guard let self, !Task.isCancelled, !self.iconHovered, !self.hudHovered else { return }
            self.quickAccessPanel?.orderOut(nil)
        }
    }

    private func hideQuickAccessNow() {
        showHoverTask?.cancel()
        hideHoverTask?.cancel()
        showHoverTask = nil
        hideHoverTask = nil
        hudHovered = false
        quickAccessPanel?.orderOut(nil)
    }

    private func showQuickAccess() {
        guard let button = statusItem?.button, let btnWindow = button.window else { return }
        if quickAccessPanel == nil {
            let hud = QuickAccessHUDView(
                store: store,
                onHoverChange: { [weak self] hovering in self?.handleHudHover(hovering) },
                onOpenFullMenu: { [weak self] in
                    self?.hideQuickAccessNow()
                    self?.togglePopover()
                }
            )
            let hosting = NSHostingController(rootView: hud)
            hosting.view.wantsLayer = true
            hosting.view.layer?.backgroundColor = NSColor.clear.cgColor

            let panel = NSPanel(
                contentRect: NSRect(x: 0, y: 0, width: 312, height: 50),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            panel.isFloatingPanel = true
            panel.level = .statusBar
            panel.hidesOnDeactivate = false
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.hasShadow = false
            panel.acceptsMouseMovedEvents = true
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            panel.contentViewController = hosting
            self.quickAccessPanel = panel
        }

        guard let panel = quickAccessPanel else { return }
        let btnRectInWindow = button.convert(button.bounds, to: nil)
        let btnRectOnScreen = btnWindow.convertToScreen(btnRectInWindow)
        let fitting = panel.contentViewController?.view.fittingSize ?? NSSize(width: 312, height: 50)
        panel.setContentSize(fitting)

        var originX = btnRectOnScreen.midX - (fitting.width / 2)
        if let screen = btnWindow.screen?.visibleFrame ?? NSScreen.main?.visibleFrame {
            originX = max(screen.minX + 8, min(originX, screen.maxX - fitting.width - 8))
        }
        let originY = btnRectOnScreen.minY - fitting.height - 6
        panel.setFrameOrigin(NSPoint(x: originX, y: originY))
        panel.orderFrontRegardless()
    }

    // MARK: - Right-Click Native Context Menu

    private func showContextMenu(event: NSEvent) {
        let menu = NSMenu()
        menu.autoenablesItems = false

        let header = NSMenuItem(title: "OMP Voice · \(statusLabel)", action: nil, keyEquivalent: "")
        header.isEnabled = false
        menu.addItem(header)
        menu.addItem(.separator())

        let hasAudio = store.connected && !store.displayedChunks.isEmpty

        let pauseItem = NSMenuItem(
            title: store.isPaused ? "Resume Narration" : "Pause Narration",
            action: #selector(menuTogglePause),
            keyEquivalent: ""
        )
        pauseItem.target = self
        pauseItem.isEnabled = store.connected && (store.state?.speaking == true || store.isPaused || hasAudio)
        menu.addItem(pauseItem)

        let backItem = NSMenuItem(title: "Rewind 15s", action: #selector(menuSeekBack), keyEquivalent: "")
        backItem.target = self
        backItem.isEnabled = hasAudio
        menu.addItem(backItem)

        let fwdItem = NSMenuItem(title: "Forward 30s", action: #selector(menuSeekForward), keyEquivalent: "")
        fwdItem.target = self
        fwdItem.isEnabled = hasAudio
        menu.addItem(fwdItem)

        let stopItem = NSMenuItem(title: "Stop", action: #selector(menuStop), keyEquivalent: "")
        stopItem.target = self
        stopItem.isEnabled = store.connected
        menu.addItem(stopItem)

        let muteItem = NSMenuItem(
            title: store.isMuted ? "Unmute Voice" : "Mute Voice",
            action: #selector(menuToggleMute),
            keyEquivalent: ""
        )
        muteItem.target = self
        muteItem.isEnabled = store.connected
        menu.addItem(muteItem)

        menu.addItem(.separator())

        let bubbleItem = NSMenuItem(
            title: "Live 70% Caption Bubble",
            action: #selector(menuToggleBubble),
            keyEquivalent: ""
        )
        bubbleItem.target = self
        bubbleItem.state = store.liveBubbleEnabled ? .on : .off
        menu.addItem(bubbleItem)

        let paraOn = store.state?.thinkingTransformEnabled ?? true
        let paraItem = NSMenuItem(
            title: "LFM3 Thinking Paraphrase",
            action: #selector(menuToggleParaphrase),
            keyEquivalent: ""
        )
        paraItem.target = self
        paraItem.state = paraOn ? .on : .off
        paraItem.isEnabled = store.connected
        menu.addItem(paraItem)

        menu.addItem(.separator())

        let openCoord = NSMenuItem(title: "Open Coordinator (ompl)", action: #selector(menuOpenCoord), keyEquivalent: "")
        openCoord.target = self
        menu.addItem(openCoord)

        let openPm = NSMenuItem(title: "Open Project Manager (ompl pm)", action: #selector(menuOpenPm), keyEquivalent: "")
        openPm.target = self
        menu.addItem(openPm)

        let openRaw = NSMenuItem(title: "Open Direct Vibe (ompl raw)", action: #selector(menuOpenRaw), keyEquivalent: "")
        openRaw.target = self
        menu.addItem(openRaw)

        menu.addItem(.separator())

        let fullItem = NSMenuItem(title: "Open Full Menu", action: #selector(menuOpenFull), keyEquivalent: "")
        fullItem.target = self
        menu.addItem(fullItem)

        let pinItem = NSMenuItem(
            title: store.isPinned ? "Unpin Floating Window" : "Pin Floating Window",
            action: #selector(menuTogglePin),
            keyEquivalent: ""
        )
        pinItem.target = self
        menu.addItem(pinItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Quit Watcher", action: #selector(menuQuit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        if let button = statusItem?.button {
            menu.popUp(positioning: nil, at: NSPoint(x: 0, y: button.bounds.height + 4), in: button)
        }
    }

    private var statusLabel: String {
        switch store.colorStatus {
        case .off: return "Disconnected"
        case .error: return "Error"
        case .warn: return store.isPaused ? "Paused" : (store.isMuted ? "Muted" : "Warming / Idle")
        case .ready: return "Ready"
        case .paraphrasing: return "Paraphrasing"
        case .speaking: return "Speaking"
        }
    }

    @objc private func menuTogglePause() { store.togglePause() }
    @objc private func menuSeekBack() { store.seek(deltaSeconds: -15) }
    @objc private func menuSeekForward() { store.seek(deltaSeconds: 30) }
    @objc private func menuStop() { store.stopSpeech() }
    @objc private func menuToggleMute() { store.toggleMute() }
    @objc private func menuToggleBubble() { store.toggleLiveBubble() }
    @objc private func menuToggleParaphrase() {
        let current = store.state?.thinkingTransformEnabled ?? true
        store.updateVoiceConfig(thinkingTransformEnabled: !current)
    }
    @objc private func menuOpenCoord() { store.launchAgentMode("coordinator") }
    @objc private func menuOpenPm() { store.launchAgentMode("pm") }
    @objc private func menuOpenRaw() { store.launchAgentMode("raw") }
    @objc private func menuOpenFull() { togglePopover() }
    @objc private func menuTogglePin() { store.togglePin() }
    @objc private func menuQuit() { NSApplication.shared.terminate(nil) }

    // MARK: - Full Menu Popover & Floating Panels

    @objc private func togglePopover() {
        hideQuickAccessNow()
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
                    contentRect: NSRect(x: 0, y: 0, width: 392, height: 615),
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

    // MARK: - Hardened Status Bar Icon

    private func renderPiVoiceIcon(status: WatcherColorStatus, muted: Bool, paused: Bool, wavePhase: Int) -> NSImage {
        // Fixed 32x18 canvas prevents menu-bar jitter when speaking ))) waves appear/disappear.
        let size = NSSize(width: 32, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            let pulseAlpha: CGFloat
            switch status {
            case .paraphrasing:
                pulseAlpha = (wavePhase % 3 == 0) ? 1.0 : (wavePhase % 3 == 1 ? 0.68 : 0.44)
            case .warn:
                pulseAlpha = paused ? 1.0 : ((wavePhase % 3 == 0) ? 1.0 : 0.76)
            default:
                pulseAlpha = 1.0
            }

            let baseColor: NSColor
            switch status {
            case .off:
                baseColor = NSColor(calibratedWhite: 0.60, alpha: 0.88)
            case .error:
                baseColor = NSColor(calibratedRed: 0.96, green: 0.28, blue: 0.26, alpha: 1.0)
            case .warn:
                baseColor = NSColor(calibratedRed: 0.96, green: 0.74, blue: 0.14, alpha: pulseAlpha)
            case .ready:
                baseColor = NSColor(calibratedRed: 0.20, green: 0.82, blue: 0.38, alpha: 1.0)
            case .paraphrasing:
                // Distinct indigo/periwinkle blue (no sound waves) while LFM3 paraphrases thinking.
                baseColor = NSColor(calibratedRed: 0.52, green: 0.56, blue: 1.00, alpha: pulseAlpha)
            case .speaking:
                // Bright sky blue for active spoken output (shows ))) speaker waves).
                baseColor = NSColor(calibratedRed: 0.24, green: 0.66, blue: 1.00, alpha: 1.0)
            }

            let showWaves = (status == .speaking && !muted)
            let showPauseBadge = (paused && !muted && status != .speaking)
            let xOffset: CGFloat = showWaves ? 0.6 : (showPauseBadge ? 2.5 : 7.8)

            // Crisp optical serif π mark
            baseColor.setStroke()

            let topBar = NSBezierPath()
            topBar.lineWidth = 2.2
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
            leftStem.lineWidth = 2.2
            leftStem.lineCapStyle = .round
            leftStem.lineJoinStyle = .round
            leftStem.move(to: NSPoint(x: 5.4 + xOffset, y: 13.3))
            leftStem.curve(
                to: NSPoint(x: 4.1 + xOffset, y: 4.6),
                controlPoint1: NSPoint(x: 5.3 + xOffset, y: 9.8),
                controlPoint2: NSPoint(x: 4.8 + xOffset, y: 6.4)
            )
            leftStem.line(to: NSPoint(x: 2.9 + xOffset, y: 4.1))
            leftStem.stroke()

            let rightStem = NSBezierPath()
            rightStem.lineWidth = 2.2
            rightStem.lineCapStyle = .round
            rightStem.lineJoinStyle = .round
            rightStem.move(to: NSPoint(x: 10.0 + xOffset, y: 13.4))
            rightStem.curve(
                to: NSPoint(x: 9.9 + xOffset, y: 6.2),
                controlPoint1: NSPoint(x: 9.8 + xOffset, y: 10.5),
                controlPoint2: NSPoint(x: 9.5 + xOffset, y: 7.9)
            )
            rightStem.curve(
                to: NSPoint(x: 12.9 + xOffset, y: 5.5),
                controlPoint1: NSPoint(x: 10.3 + xOffset, y: 4.3),
                controlPoint2: NSPoint(x: 12.1 + xOffset, y: 4.5)
            )
            rightStem.stroke()

            if showWaves {
                let waveCenter = NSPoint(x: 14.6, y: 9.0)
                let radii: [CGFloat] = [4.4, 7.8, 11.2]
                for (idx, radius) in radii.enumerated() {
                    let alpha: CGFloat = (idx == wavePhase % 3) ? 1.0 : (idx == (wavePhase + 1) % 3 ? 0.68 : 0.36)
                    baseColor.withAlphaComponent(alpha).setStroke()
                    let arc = NSBezierPath()
                    arc.lineWidth = 1.95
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
            } else if showPauseBadge {
                // Clean twin pause bars beside π when narration is paused.
                baseColor.setFill()
                NSBezierPath(roundedRect: NSRect(x: 20.0, y: 5.2, width: 2.3, height: 7.6), xRadius: 1.0, yRadius: 1.0).fill()
                NSBezierPath(roundedRect: NSRect(x: 24.1, y: 5.2, width: 2.3, height: 7.6), xRadius: 1.0, yRadius: 1.0).fill()
            }

            if muted {
                let slash = NSBezierPath()
                slash.lineWidth = 1.9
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
