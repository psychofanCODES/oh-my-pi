import AppKit
import SwiftUI

struct QuickAccessHUDView: View {
    @ObservedObject var store: WatcherStore
    let onHoverChange: (Bool) -> Void
    let onOpenFullMenu: () -> Void

    var body: some View {
        HStack(spacing: 5) {
            QuickIconButton(
                symbol: "gobackward.15",
                label: "15s",
                enabled: store.connected && !store.displayedChunks.isEmpty,
                tint: .primary,
                active: false,
                helpText: "Rewind 15 seconds",
                action: { store.seek(deltaSeconds: -15) }
            )

            QuickIconButton(
                symbol: store.isPaused ? "play.fill" : "pause.fill",
                label: store.isPaused ? "Play" : "Pause",
                enabled: store.connected && (store.state?.speaking == true || store.isPaused || !store.displayedChunks.isEmpty),
                tint: store.isPaused ? Color(red: 0.96, green: 0.74, blue: 0.12) : Color(red: 0.24, green: 0.64, blue: 1.00),
                active: store.isPaused,
                helpText: store.isPaused ? "Resume narration" : "Pause narration",
                action: { store.togglePause() }
            )

            QuickIconButton(
                symbol: "goforward.30",
                label: "30s",
                enabled: store.connected && !store.displayedChunks.isEmpty,
                tint: .primary,
                active: false,
                helpText: "Forward 30 seconds",
                action: { store.seek(deltaSeconds: 30) }
            )

            Divider()
                .frame(height: 22)
                .overlay(Color.white.opacity(0.14))
                .padding(.horizontal, 1)

            QuickIconButton(
                symbol: store.isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill",
                label: store.isMuted ? "Muted" : "Mute",
                enabled: store.connected,
                tint: Color(red: 0.96, green: 0.74, blue: 0.12),
                active: store.isMuted,
                helpText: store.isMuted ? "Unmute voice" : "Mute voice",
                action: { store.toggleMute() }
            )

            QuickIconButton(
                symbol: store.liveBubbleEnabled ? "captions.bubble.fill" : "captions.bubble",
                label: "Bubble",
                enabled: true,
                tint: Color(red: 0.24, green: 0.64, blue: 1.00),
                active: store.liveBubbleEnabled,
                helpText: store.liveBubbleEnabled ? "Hide 70% live caption bubble" : "Show 70% live caption bubble",
                action: { store.toggleLiveBubble() }
            )

            QuickIconButton(
                symbol: "slider.horizontal.3",
                label: "Menu",
                enabled: true,
                tint: .primary,
                active: false,
                helpText: "Open full menu",
                action: onOpenFullMenu
            )
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color(red: 0.09, green: 0.10, blue: 0.13).opacity(0.94))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Color.white.opacity(0.18), lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.36), radius: 10, y: 4)
        .onHover { hovering in
            onHoverChange(hovering)
        }
        .focusEffectDisabled()
    }
}

private struct QuickIconButton: View {
    let symbol: String
    let label: String
    let enabled: Bool
    let tint: Color
    let active: Bool
    let helpText: String
    let action: () -> Void

    @State private var hovered = false

    var body: some View {
        Button(action: {
            if enabled { action() }
        }) {
            VStack(spacing: 2) {
                Image(systemName: symbol)
                    .font(.system(size: 13, weight: .semibold))
                Text(label)
                    .font(.system(size: 9, weight: .medium))
            }
            .foregroundStyle(foreground)
            .frame(width: 44, height: 36)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(background)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(border, lineWidth: 0.8)
            )
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .focusEffectDisabled()
        .help(helpText)
        .onHover { over in
            withAnimation(.easeOut(duration: 0.10)) {
                hovered = over
            }
            if over && enabled {
                NSCursor.pointingHand.set()
            } else {
                NSCursor.arrow.set()
            }
        }
    }

    private var foreground: Color {
        if !enabled { return Color.white.opacity(0.30) }
        if active { return .white }
        return hovered ? .white : Color.white.opacity(0.86)
    }

    private var background: Color {
        if active { return tint.opacity(hovered ? 0.90 : 0.72) }
        if !enabled { return Color.white.opacity(0.03) }
        return hovered ? Color.white.opacity(0.18) : Color.white.opacity(0.07)
    }

    private var border: Color {
        if active { return Color.white.opacity(hovered ? 0.36 : 0.20) }
        return hovered && enabled ? Color.white.opacity(0.28) : Color.white.opacity(0.08)
    }
}
