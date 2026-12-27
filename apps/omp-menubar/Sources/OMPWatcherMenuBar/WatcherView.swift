import AppKit
import SwiftUI

struct WatcherView: View {
    @ObservedObject var store: WatcherStore
    private let speedPresets: [Double] = [0.85, 1.0, 1.15]

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            headerRow
            transportRow
            speedRow
            voiceControlsCard
            togglesRow
            transcriptCard
            agentSwitcherRow
            infraStrip
            if let msg = store.statusMessage {
                HStack(spacing: 6) {
                    Image(systemName: "info.circle.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                    Text(msg)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.primary.opacity(0.85))
                        .lineLimit(2)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                .overlay(
                    RoundedRectangle(cornerRadius: 8)
                        .strokeBorder(Color.primary.opacity(0.10), lineWidth: 1)
                )
            }
            footerRow
        }
        .padding(14)
        .frame(width: 392)
        .background(.regularMaterial)
        .focusEffectDisabled()
    }

    private var voiceOptions: [VoiceOptionItem] {
        if let list = store.state?.availableVoices, !list.isEmpty {
            return list
        }
        return [
            VoiceOptionItem(id: "hugh", label: "hugh"),
            VoiceOptionItem(id: "easton", label: "easton"),
            VoiceOptionItem(id: "delia", label: "delia"),
            VoiceOptionItem(id: "harper", label: "harper"),
            VoiceOptionItem(id: "edwin", label: "edwin"),
            VoiceOptionItem(id: "miles", label: "miles"),
        ]
    }

    private var voiceControlsCard: some View {
        let mode = store.state?.voiceMode ?? "single"
        let isDual = (mode == "dual")
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Speaker")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                HStack(spacing: 3) {
                    HoverActionButton(
                        role: .segmented,
                        enabled: store.connected,
                        active: !isDual,
                        activeTint: Color(red: 0.24, green: 0.64, blue: 1.00),
                        cornerRadius: 6,
                        horizontalPadding: 9,
                        height: 22,
                        action: { store.updateVoiceConfig(voiceMode: "single") }
                    ) {
                        Text("1 Voice")
                            .font(.system(size: 11, weight: !isDual ? .semibold : .medium))
                    }
                    HoverActionButton(
                        role: .segmented,
                        enabled: store.connected,
                        active: isDual,
                        activeTint: Color(red: 0.24, green: 0.64, blue: 1.00),
                        cornerRadius: 6,
                        horizontalPadding: 9,
                        height: 22,
                        action: { store.updateVoiceConfig(voiceMode: "dual") }
                    ) {
                        Text("2 Voices")
                            .font(.system(size: 11, weight: isDual ? .semibold : .medium))
                    }
                }
                .padding(2)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7.5))
            }

            if !isDual {
                let current = (store.state?.voiceSingle?.isEmpty == false ? store.state?.voiceSingle : nil) ?? store.state?.voice ?? "hugh"
                voicePickerRow(title: "Narrator", selected: current, role: nil) { next in
                    store.updateVoiceConfig(voiceSingle: next)
                }
            } else {
                voicePickerRow(title: "Replies", selected: store.state?.voiceNotify ?? "delia", role: "notify") { next in
                    store.updateVoiceConfig(voiceNotify: next)
                }
                voicePickerRow(title: "Explain", selected: store.state?.voiceExplain ?? "easton", role: "explain") { next in
                    store.updateVoiceConfig(voiceExplain: next)
                }
                voicePickerRow(title: "Alerts", selected: store.state?.voiceAlert ?? "easton", role: "alert") { next in
                    store.updateVoiceConfig(voiceAlert: next)
                }
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(Color.primary.opacity(0.11), lineWidth: 1)
        )
    }

    private func voicePickerRow(
        title: String,
        selected: String,
        role: String?,
        onSelect: @escaping (String) -> Void
    ) -> some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.secondary)
                .frame(width: 52, alignment: .leading)
            Picker("", selection: Binding(
                get: { selected },
                set: { onSelect($0) }
            )) {
                ForEach(voiceOptions) { opt in
                    Text(opt.label).tag(opt.id)
                }
            }
            .labelsHidden()
            .pickerStyle(.menu)
            .disabled(!store.connected)
            .frame(maxWidth: .infinity, alignment: .leading)
            HoverActionButton(
                role: .compact,
                enabled: store.connected && !selected.isEmpty,
                cornerRadius: 6,
                horizontalPadding: 8,
                height: 22,
                action: { store.previewVoice(selected, role: role) }
            ) {
                HStack(spacing: 3.5) {
                    Image(systemName: "play.fill")
                        .font(.system(size: 8.5, weight: .bold))
                    Text("Preview")
                        .font(.system(size: 10.5, weight: .semibold))
                }
            }
        }
    }

    private var togglesRow: some View {
        let paraphraseOn = store.state?.thinkingTransformEnabled ?? true
        return HStack(spacing: 8) {
            HoverActionButton(
                role: .primary,
                enabled: store.connected,
                active: paraphraseOn,
                activeTint: Color(red: 0.52, green: 0.56, blue: 1.00),
                cornerRadius: 8,
                height: 28,
                expandWidth: true,
                action: { store.updateVoiceConfig(thinkingTransformEnabled: !paraphraseOn) }
            ) {
                HStack(spacing: 5) {
                    Image(systemName: paraphraseOn ? "sparkles" : "sparkles.slash")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text(paraphraseOn ? "Paraphrase On" : "Paraphrase Off")
                        .font(.system(size: 11, weight: .semibold))
                }
            }
            .help("Turn off if fast models swamp LFM3; spoken replies always take priority.")

            HoverActionButton(
                role: .primary,
                enabled: true,
                active: store.liveBubbleEnabled,
                activeTint: Color(red: 0.24, green: 0.64, blue: 1.00),
                cornerRadius: 8,
                height: 28,
                expandWidth: true,
                action: { store.toggleLiveBubble() }
            ) {
                HStack(spacing: 5) {
                    Image(systemName: store.liveBubbleEnabled ? "captions.bubble.fill" : "captions.bubble")
                        .font(.system(size: 10.5, weight: .semibold))
                    Text(store.liveBubbleEnabled ? "Live Bubble On" : "Live Bubble Off")
                        .font(.system(size: 11, weight: .semibold))
                }
            }
            .help("Show the 70% always-on-top bubble with the last 2 live sentences.")
        }
    }

    private var agentSwitcherRow: some View {
        HStack(spacing: 6) {
            Text("Open")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.secondary)
            HoverActionButton(
                role: .compact,
                cornerRadius: 7,
                horizontalPadding: 8,
                height: 25,
                expandWidth: true,
                action: { store.launchAgentMode("coordinator") }
            ) {
                Text("Coordinator")
                    .font(.system(size: 11, weight: .semibold))
            }
            HoverActionButton(
                role: .compact,
                cornerRadius: 7,
                horizontalPadding: 8,
                height: 25,
                expandWidth: true,
                action: { store.launchAgentMode("pm") }
            ) {
                Text("Project Mgr")
                    .font(.system(size: 11, weight: .semibold))
            }
            HoverActionButton(
                role: .compact,
                cornerRadius: 7,
                horizontalPadding: 8,
                height: 25,
                expandWidth: true,
                action: { store.launchAgentMode("raw") }
            ) {
                Text("Direct Vibe")
                    .font(.system(size: 11, weight: .semibold))
            }
        }
    }

    private var headerRow: some View {
        HStack(spacing: 10) {
            ZStack {
                if store.colorStatus == .speaking || store.colorStatus == .ready {
                    Circle()
                        .fill(swiftColor(for: store.colorStatus).opacity(0.26))
                        .frame(width: 20, height: 20)
                }
                Circle()
                    .fill(swiftColor(for: store.colorStatus))
                    .frame(width: 10.5, height: 10.5)
                    .overlay(
                        Circle()
                            .strokeBorder(Color.white.opacity(0.25), lineWidth: 0.75)
                    )
            }
            .frame(width: 20, height: 20)

            VStack(alignment: .leading, spacing: 1.5) {
                Text("OMP Voice & AI")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.primary)
                Text(connectionSubtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            HoverActionButton(
                role: .primary,
                active: store.isPinned,
                activeTint: Color(red: 0.36, green: 0.64, blue: 1.00),
                cornerRadius: 8,
                horizontalPadding: 10,
                height: 28,
                action: { store.togglePin() }
            ) {
                HStack(spacing: 5) {
                    Image(systemName: store.isPinned ? "pin.fill" : "pin")
                        .font(.system(size: 11, weight: .semibold))
                    Text(store.isPinned ? "Pinned" : "Pin")
                        .font(.system(size: 11.5, weight: .semibold))
                }
            }
            .help(store.isPinned ? "Unpin floating window" : "Pin as floating window")
        }
    }

    private var transportRow: some View {
        HStack(spacing: 6) {
            HoverActionButton(
                role: .primary,
                enabled: store.connected && !store.displayedChunks.isEmpty,
                cornerRadius: 8.5,
                horizontalPadding: 6,
                height: 34,
                expandWidth: true,
                action: { store.seek(deltaSeconds: -15) }
            ) {
                HStack(spacing: 3.5) {
                    Image(systemName: "gobackward.15")
                        .font(.system(size: 11.5, weight: .semibold))
                    Text("15s")
                        .font(.system(size: 11.5, weight: .medium))
                }
            }
            .help("Rewind 15 seconds")

            HoverActionButton(
                role: .primary,
                enabled: store.connected && (store.state?.speaking == true || store.isPaused || !store.displayedChunks.isEmpty),
                active: store.isPaused,
                activeTint: Color(red: 0.96, green: 0.74, blue: 0.12),
                cornerRadius: 8.5,
                horizontalPadding: 6,
                height: 34,
                expandWidth: true,
                action: { store.togglePause() }
            ) {
                HStack(spacing: 4) {
                    Image(systemName: store.isPaused ? "play.fill" : "pause.fill")
                        .font(.system(size: 11, weight: .bold))
                    Text(store.isPaused ? "Play" : "Pause")
                        .font(.system(size: 11.5, weight: .semibold))
                }
            }

            HoverActionButton(
                role: .primary,
                enabled: store.connected && !store.displayedChunks.isEmpty,
                cornerRadius: 8.5,
                horizontalPadding: 6,
                height: 34,
                expandWidth: true,
                action: { store.seek(deltaSeconds: 30) }
            ) {
                HStack(spacing: 3.5) {
                    Image(systemName: "goforward.30")
                        .font(.system(size: 11.5, weight: .semibold))
                    Text("30s")
                        .font(.system(size: 11.5, weight: .medium))
                }
            }
            .help("Forward 30 seconds")

            HoverActionButton(
                role: .destructive,
                enabled: store.connected,
                cornerRadius: 8.5,
                horizontalPadding: 0,
                height: 34,
                fixedWidth: 36,
                action: { store.stopSpeech() }
            ) {
                Image(systemName: "stop.fill")
                    .font(.system(size: 11, weight: .bold))
            }
            .help("Stop narration")

            HoverActionButton(
                role: .primary,
                enabled: store.connected && !store.displayedChunks.isEmpty,
                cornerRadius: 8.5,
                horizontalPadding: 0,
                height: 34,
                fixedWidth: 36,
                action: { store.replay(utteranceId: store.selectedUtteranceId, fromIndex: 0) }
            ) {
                Image(systemName: "arrow.counterclockwise")
                    .font(.system(size: 11.5, weight: .semibold))
            }
            .help("Replay from start")

            HoverActionButton(
                role: .primary,
                enabled: store.connected,
                active: store.state?.muted == true,
                activeTint: Color(red: 0.96, green: 0.74, blue: 0.12),
                cornerRadius: 8.5,
                horizontalPadding: 0,
                height: 34,
                fixedWidth: 36,
                action: { store.toggleMute() }
            ) {
                Image(systemName: (store.state?.muted == true) ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .font(.system(size: 13, weight: .semibold))
            }
            .help((store.state?.muted == true) ? "Unmute voice" : "Mute voice")
        }
    }

    private var speedRow: some View {
        HStack(spacing: 10) {
            Text("Speed")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(.secondary)

            HStack(spacing: 3) {
                ForEach(speedPresets, id: \.self) { preset in
                    let isCurrent = abs((store.state?.speed ?? 1.0) - preset) < 0.03
                    HoverActionButton(
                        role: .segmented,
                        enabled: store.connected,
                        active: isCurrent,
                        activeTint: Color(red: 0.36, green: 0.64, blue: 1.00),
                        cornerRadius: 6.5,
                        horizontalPadding: 11,
                        height: 24,
                        action: { store.setSpeed(preset) }
                    ) {
                        Text(String(format: preset == 1.0 ? "1.0×" : "%.2f×", preset))
                            .font(.system(size: 11.5, weight: isCurrent ? .semibold : .medium))
                            .monospacedDigit()
                    }
                }
            }
            .padding(3)
            .background(Color.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 9))
            .overlay(
                RoundedRectangle(cornerRadius: 9)
                    .strokeBorder(Color.primary.opacity(0.10), lineWidth: 1)
            )

            Spacer()

            if let voice = store.state?.voice, !voice.isEmpty {
                Text("Voice: \(voice)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.primary.opacity(0.8))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(Color.primary.opacity(0.07), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(Color.primary.opacity(0.12), lineWidth: 1)
                    )
            }
        }
    }

    private var transcriptCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                HStack(spacing: 5) {
                    Image(systemName: store.state?.speechMode == "all" ? "exclamationmark.triangle.fill" : "waveform")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(store.state?.speechMode == "all" ? Color(red: 0.96, green: 0.74, blue: 0.12) : Color(red: 0.36, green: 0.64, blue: 1.00))
                    Text(spokenBadgeText)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(store.state?.speechMode == "all" ? Color(red: 0.96, green: 0.74, blue: 0.12) : .primary)
                        .lineLimit(1)
                }
                Spacer()
                if let history = store.state?.history, history.count > 1 {
                    HStack(spacing: 4) {
                        ForEach(Array(history.prefix(4).enumerated()), id: \.element.id) { idx, item in
                            let selected = (store.selectedUtteranceId ?? store.state?.utteranceId) == item.id
                            HoverActionButton(
                                role: .segmented,
                                active: selected,
                                activeTint: Color(red: 0.36, green: 0.64, blue: 1.00),
                                cornerRadius: 5.5,
                                horizontalPadding: 7,
                                height: 20,
                                action: { store.selectedUtteranceId = item.id }
                            ) {
                                Text(idx == 0 ? "Latest" : "#\(idx + 1)")
                                    .font(.system(size: 10.5, weight: selected ? .semibold : .medium))
                            }
                        }
                    }
                }
            }

            if !store.connected {
                disconnectedEmptyState
            } else if store.displayedChunks.isEmpty {
                waitingEmptyState
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            ForEach(store.displayedChunks) { chunk in
                                TranscriptSentenceRow(
                                    text: chunk.text,
                                    isActive: isChunkActive(chunk),
                                    action: {
                                        store.replay(utteranceId: store.displayedUtterance?.id, fromIndex: chunk.index)
                                    }
                                )
                                .id(chunk.index)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    .frame(height: 192)
                    .onChange(of: store.state?.activeChunkIndex ?? -1) { _, newIdx in
                        if newIdx >= 0 && store.displayedUtterance?.id == store.state?.utteranceId {
                            withAnimation(.easeInOut(duration: 0.2)) {
                                proxy.scrollTo(newIdx, anchor: .center)
                            }
                        }
                    }
                }
            }
        }
        .padding(12)
        .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(Color.primary.opacity(0.11), lineWidth: 1)
        )
    }

    private var disconnectedEmptyState: some View {
        VStack(spacing: 8) {
            ZStack {
                Circle()
                    .fill(Color.primary.opacity(0.06))
                    .frame(width: 40, height: 40)
                Image(systemName: "waveform.path.ecg")
                    .font(.system(size: 18, weight: .medium))
                    .foregroundStyle(.secondary)
            }
            Text("No live OMP session connected")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(.primary)
            Text("Click Coordinator below or run:")
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Text("ompl")
                .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(Color(red: 0.54, green: 0.74, blue: 1.00))
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(Color(red: 0.36, green: 0.64, blue: 1.00).opacity(0.13), in: RoundedRectangle(cornerRadius: 6))
                .overlay(
                    RoundedRectangle(cornerRadius: 6)
                        .strokeBorder(Color(red: 0.36, green: 0.64, blue: 1.00).opacity(0.32), lineWidth: 1)
                )
        }
        .frame(maxWidth: .infinity)
        .frame(height: 148)
        .padding(.horizontal, 6)
    }

    private var waitingEmptyState: some View {
        VStack(spacing: 7) {
            ZStack {
                Circle()
                    .fill(Color.primary.opacity(0.06))
                    .frame(width: 38, height: 38)
                Image(systemName: "text.bubble")
                    .font(.system(size: 17, weight: .medium))
                    .foregroundStyle(.secondary)
            }
            Text("Waiting for spoken reply")
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(.primary)
            Text("Answers read aloud appear here sentence by sentence. Hover and click any line to replay from that spot.")
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .frame(height: 148)
        .padding(.horizontal, 10)
    }

    private var infraStrip: some View {
        HStack(spacing: 9) {
            HStack(spacing: 6.5) {
                Circle()
                    .fill(store.lfmOnline ? Color(red: 0.20, green: 0.80, blue: 0.36) : (store.lfmLoading ? Color(red: 0.96, green: 0.74, blue: 0.12) : Color(white: 0.56)))
                    .frame(width: 8, height: 8)
                VStack(alignment: .leading, spacing: 0.5) {
                    Text(lfmLabel)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.primary.opacity(0.92))
                    if let tps = store.lfmTokPerSec, store.lfmOnline {
                        Text(String(format: "%.1f tok/s", tps))
                            .font(.system(size: 10, weight: .medium))
                            .foregroundStyle(.secondary)
                            .monospacedDigit()
                    }
                }
            }
            Spacer()
            HoverActionButton(
                role: .compact,
                enabled: store.connected && !store.lfmOnline,
                cornerRadius: 6,
                horizontalPadding: 9,
                height: 22,
                action: { store.wakeLfm() }
            ) {
                Text("Wake")
                    .font(.system(size: 11, weight: .semibold))
            }
            HoverActionButton(
                role: .compact,
                enabled: store.connected && (store.lfmOnline || store.lfmLoading),
                cornerRadius: 6,
                horizontalPadding: 9,
                height: 22,
                action: { store.stopLfm() }
            ) {
                Text("Stop")
                    .font(.system(size: 11, weight: .semibold))
            }

            Rectangle()
                .fill(Color.primary.opacity(0.14))
                .frame(width: 1, height: 18)

            HStack(spacing: 5) {
                Circle()
                    .fill(store.remote4090Online ? Color(red: 0.20, green: 0.80, blue: 0.36) : Color(white: 0.56))
                    .frame(width: 7.5, height: 7.5)
                Text(store.remote4090Online ? "4090 on" : "4090 off")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(store.remote4090Online ? .primary : .secondary)
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .strokeBorder(Color.primary.opacity(0.11), lineWidth: 1)
        )
    }

    private var footerRow: some View {
        VStack(spacing: 8) {
            Rectangle()
                .fill(Color.primary.opacity(0.09))
                .frame(height: 1)
            HStack {
                Text(store.state?.speaking == true ? "Speaking now · click any line to jump" : "Click a line to replay from there")
                    .font(.system(size: 10.5))
                    .foregroundStyle(.secondary)
                Spacer()
                HoverActionButton(
                    role: .subtle,
                    cornerRadius: 6,
                    horizontalPadding: 8,
                    height: 22,
                    action: { NSApplication.shared.terminate(nil) }
                ) {
                    Text("Quit Watcher")
                        .font(.system(size: 11, weight: .medium))
                }
            }
        }
    }

    private var connectionSubtitle: String {
        if let err = store.lastError { return err }
        guard store.connected, let st = store.state else {
            return "Waiting for ompl session"
        }
        if st.speaking { return "Speaking aloud right now" }
        if st.paused == true { return "Connected · Narration paused" }
        if st.thinkingTransforming == true { return "LFM3 paraphrasing thinking…" }
        if st.muted { return "Connected · Voice muted" }
        if let cwd = st.cwd, !cwd.isEmpty {
            let folder = (cwd as NSString).lastPathComponent
            return "Connected · \(folder)"
        }
        return "Connected to OMP"
    }

    private var spokenBadgeText: String {
        guard let mode = store.state?.speechMode else {
            return "Transcript · Answers only"
        }
        if mode == "all" {
            return "Spoken: Answers + Thinking (mode: all)"
        }
        let role = store.displayedUtterance?.role ?? "answer"
        let roleLabel = role == "alert" ? "Alert" : role == "notify" ? "Short reply" : "Answer"
        return "Spoken: \(roleLabel) · Thinking NOT read"
    }

    private var lfmLabel: String {
        if store.lfmOnline { return "LFM3 MLX ready" }
        if store.lfmLoading { return "LFM3 loading…" }
        return "LFM3 off (idle)"
    }

    private func isChunkActive(_ chunk: SpeechChunkItem) -> Bool {
        guard let st = store.state, st.speaking, st.activeChunkIndex >= 0 else { return false }
        return store.displayedUtterance?.id == st.utteranceId && chunk.index == st.activeChunkIndex
    }

    private func swiftColor(for status: WatcherColorStatus) -> Color {
        switch status {
        case .off: return Color(white: 0.56)
        case .error: return Color(red: 0.96, green: 0.28, blue: 0.26)
        case .warn: return Color(red: 0.96, green: 0.74, blue: 0.12)
        case .ready: return Color(red: 0.20, green: 0.80, blue: 0.36)
        case .paraphrasing: return Color(red: 0.52, green: 0.56, blue: 1.00)
        case .speaking: return Color(red: 0.24, green: 0.64, blue: 1.00)
        }
    }
}

private enum HoverButtonRole {
    case destructive
    case primary
    case segmented
    case compact
    case subtle
}

private struct HoverActionButton<Label: View>: View {
    let role: HoverButtonRole
    var enabled: Bool = true
    var active: Bool = false
    var activeTint: Color = Color(red: 0.36, green: 0.64, blue: 1.00)
    var cornerRadius: CGFloat = 8
    var horizontalPadding: CGFloat = 10
    var height: CGFloat = 30
    var expandWidth: Bool = false
    var fixedWidth: CGFloat? = nil
    let action: () -> Void
    @ViewBuilder let label: () -> Label

    @State private var isHovered = false

    var body: some View {
        Button(action: {
            if enabled { action() }
        }) {
            label()
                .foregroundStyle(foregroundColor)
                .padding(.horizontal, fixedWidth == nil ? horizontalPadding : 0)
                .frame(width: fixedWidth, height: height)
                .frame(maxWidth: expandWidth ? .infinity : nil)
                .contentShape(RoundedRectangle(cornerRadius: cornerRadius))
        }
        .buttonStyle(
            WatcherControlButtonStyle(
                role: role,
                enabled: enabled,
                active: active,
                activeTint: activeTint,
                isHovered: isHovered && enabled,
                cornerRadius: cornerRadius
            )
        )
        .disabled(!enabled)
        .focusEffectDisabled()
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isHovered = hovering
            }
            if hovering && enabled {
                NSCursor.pointingHand.set()
            } else {
                NSCursor.arrow.set()
            }
        }
        .onDisappear {
            if isHovered {
                isHovered = false
                NSCursor.arrow.set()
            }
        }
    }

    private var foregroundColor: Color {
        if !enabled {
            return active ? activeTint.opacity(0.62) : Color.primary.opacity(0.36)
        }
        if role == .destructive {
            return .white
        }
        if active {
            return .white
        }
        if role == .subtle {
            return isHovered ? .primary : .secondary
        }
        return isHovered ? .primary : .primary.opacity(0.90)
    }
}

private struct WatcherControlButtonStyle: ButtonStyle {
    let role: HoverButtonRole
    let enabled: Bool
    let active: Bool
    let activeTint: Color
    let isHovered: Bool
    let cornerRadius: CGFloat

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed && enabled
        configuration.label
            .background(
                RoundedRectangle(cornerRadius: cornerRadius)
                    .fill(backgroundColor(pressed: pressed))
            )
            .overlay(
                RoundedRectangle(cornerRadius: cornerRadius)
                    .strokeBorder(borderColor(pressed: pressed), lineWidth: 1)
            )
            .scaleEffect(pressed ? 0.965 : 1.0)
            .animation(.easeOut(duration: 0.10), value: pressed)
            .animation(.easeOut(duration: 0.12), value: isHovered)
    }

    private func backgroundColor(pressed: Bool) -> Color {
        switch role {
        case .destructive:
            let base = Color(red: 0.86, green: 0.24, blue: 0.24)
            if !enabled { return base.opacity(0.32) }
            if pressed { return Color(red: 0.72, green: 0.17, blue: 0.17) }
            return isHovered ? Color(red: 0.96, green: 0.30, blue: 0.28) : base

        case .primary:
            if active {
                if !enabled { return activeTint.opacity(0.24) }
                if pressed { return activeTint.opacity(0.62) }
                return isHovered ? activeTint.opacity(0.92) : activeTint.opacity(0.76)
            }
            if !enabled { return Color.primary.opacity(0.055) }
            if pressed { return Color.primary.opacity(0.22) }
            return isHovered ? Color.primary.opacity(0.165) : Color.primary.opacity(0.095)

        case .segmented:
            if active {
                if !enabled { return activeTint.opacity(0.20) }
                if pressed { return activeTint.opacity(0.65) }
                return isHovered ? activeTint.opacity(0.94) : activeTint.opacity(0.80)
            }
            if !enabled { return .clear }
            if pressed { return Color.primary.opacity(0.18) }
            return isHovered ? Color.primary.opacity(0.125) : .clear

        case .compact:
            if !enabled { return Color.primary.opacity(0.05) }
            if pressed { return Color.primary.opacity(0.23) }
            return isHovered ? Color.primary.opacity(0.18) : Color.primary.opacity(0.10)

        case .subtle:
            if pressed { return Color.primary.opacity(0.16) }
            return isHovered ? Color.primary.opacity(0.10) : .clear
        }
    }

    private func borderColor(pressed: Bool) -> Color {
        switch role {
        case .destructive:
            if !enabled { return Color(red: 0.96, green: 0.34, blue: 0.32).opacity(0.25) }
            return isHovered || pressed ? Color.white.opacity(0.32) : Color.white.opacity(0.14)

        case .primary:
            if active && enabled {
                return isHovered ? Color.white.opacity(0.38) : activeTint.opacity(0.95)
            }
            if !enabled { return Color.primary.opacity(0.08) }
            return isHovered || pressed ? Color.primary.opacity(0.30) : Color.primary.opacity(0.13)

        case .segmented:
            if active && enabled {
                return isHovered ? Color.white.opacity(0.32) : Color.white.opacity(0.16)
            }
            if active && !enabled {
                return activeTint.opacity(0.35)
            }
            return isHovered ? Color.primary.opacity(0.18) : .clear

        case .compact:
            if !enabled { return Color.primary.opacity(0.09) }
            return isHovered || pressed ? Color.primary.opacity(0.30) : Color.primary.opacity(0.14)

        case .subtle:
            return isHovered ? Color.primary.opacity(0.14) : .clear
        }
    }
}

private struct TranscriptSentenceRow: View {
    let text: String
    let isActive: Bool
    let action: () -> Void

    @State private var isHovered = false

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 8) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(isActive ? Color(red: 0.36, green: 0.64, blue: 1.00) : (isHovered ? Color.primary.opacity(0.30) : Color.clear))
                    .frame(width: 3)
                Text(text)
                    .font(.system(size: 12.5, weight: isActive ? .semibold : .regular))
                    .foregroundStyle(isActive || isHovered ? Color.primary : Color.secondary)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if isHovered {
                    Image(systemName: "play.fill")
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(Color(red: 0.36, green: 0.64, blue: 1.00))
                        .padding(.top, 3)
                }
            }
            .padding(.vertical, 7)
            .padding(.horizontal, 9)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(
                        isActive
                            ? Color(red: 0.36, green: 0.64, blue: 1.00).opacity(isHovered ? 0.22 : 0.16)
                            : Color.primary.opacity(isHovered ? 0.11 : 0.05)
                    )
            )
            .overlay(
                RoundedRectangle(cornerRadius: 8)
                    .strokeBorder(
                        isActive
                            ? Color(red: 0.36, green: 0.64, blue: 1.00).opacity(isHovered ? 0.55 : 0.35)
                            : (isHovered ? Color.primary.opacity(0.22) : Color.primary.opacity(0.06)),
                        lineWidth: 1
                    )
            )
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .onHover { hovering in
            withAnimation(.easeOut(duration: 0.12)) {
                isHovered = hovering
            }
            if hovering {
                NSCursor.pointingHand.set()
            } else {
                NSCursor.arrow.set()
            }
        }
        .onDisappear {
            if isHovered {
                isHovered = false
                NSCursor.arrow.set()
            }
        }
        .help("Click to replay from this sentence")
    }
}
