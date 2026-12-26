import SwiftUI

struct WatcherView: View {
    @ObservedObject var store: WatcherStore
    private let speedPresets: [Double] = [0.85, 1.0, 1.15]

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            headerRow
            transportRow
            speedRow
            transcriptCard
            infraStrip
            if let msg = store.statusMessage {
                Text(msg)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            footerRow
        }
        .padding(14)
        .frame(width: 376)
        .background(.regularMaterial)
    }

    private var headerRow: some View {
        HStack(spacing: 10) {
            Circle()
                .fill(swiftColor(for: store.colorStatus))
                .frame(width: 10, height: 10)
            VStack(alignment: .leading, spacing: 1) {
                Text("OMP Voice & AI")
                    .font(.system(size: 14, weight: .semibold))
                Text(connectionSubtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            Button {
                store.togglePin()
            } label: {
                Label(store.isPinned ? "Pinned" : "Pin", systemImage: store.isPinned ? "pin.fill" : "pin")
                    .font(.system(size: 11, weight: .medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
    }

    private var transportRow: some View {
        HStack(spacing: 8) {
            Button {
                store.stopSpeech()
            } label: {
                Label("Stop", systemImage: "stop.fill")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
            .controlSize(.large)
            .disabled(!store.connected)

            Button {
                store.rewindOneSentence()
            } label: {
                Label("Back 1", systemImage: "gobackward")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .disabled(!store.connected || store.displayedChunks.isEmpty)

            Button {
                store.replay(utteranceId: store.selectedUtteranceId, fromIndex: 0)
            } label: {
                Label("Replay", systemImage: "arrow.counterclockwise")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .controlSize(.large)
            .disabled(!store.connected || store.displayedChunks.isEmpty)

            Button {
                store.toggleMute()
            } label: {
                Image(systemName: (store.state?.muted == true) ? "speaker.slash.fill" : "speaker.wave.2.fill")
                    .frame(width: 22)
            }
            .buttonStyle(.bordered)
            .tint((store.state?.muted == true) ? .orange : .secondary)
            .controlSize(.large)
            .disabled(!store.connected)
            .help((store.state?.muted == true) ? "Unmute voice" : "Mute voice")
        }
    }

    private var speedRow: some View {
        HStack(spacing: 8) {
            Text("Speed")
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(.secondary)
            ForEach(speedPresets, id: \.self) { preset in
                let isCurrent = abs((store.state?.speed ?? 1.0) - preset) < 0.03
                Button {
                    store.setSpeed(preset)
                } label: {
                    Text(String(format: preset == 1.0 ? "1.0×" : "%.2f×", preset))
                        .font(.system(size: 11, weight: isCurrent ? .semibold : .regular))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                }
                .buttonStyle(.bordered)
                .tint(isCurrent ? .accentColor : .secondary)
                .controlSize(.small)
                .disabled(!store.connected)
            }
            Spacer()
            if let voice = store.state?.voice, !voice.isEmpty {
                Text("Voice: \(voice)")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Color.secondary.opacity(0.12), in: Capsule())
            }
        }
    }

    private var transcriptCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text(spokenBadgeText)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(store.state?.speechMode == "all" ? .orange : .primary)
                Spacer()
                if let history = store.state?.history, history.count > 1 {
                    HStack(spacing: 4) {
                        ForEach(Array(history.prefix(4).enumerated()), id: \.element.id) { idx, item in
                            let selected = (store.selectedUtteranceId ?? store.state?.utteranceId) == item.id
                            Button(idx == 0 ? "Latest" : "#\(idx + 1)") {
                                store.selectedUtteranceId = item.id
                            }
                            .buttonStyle(.bordered)
                            .tint(selected ? .accentColor : .secondary)
                            .controlSize(.mini)
                        }
                    }
                }
            }

            if !store.connected {
                emptyState(
                    icon: "waveform.path.ecg",
                    title: "No live OMP session connected",
                    detail: "When you are ready, exit your old omfl tab and run omfl -yt -c to connect live speech controls."
                )
            } else if store.displayedChunks.isEmpty {
                emptyState(
                    icon: "text.bubble",
                    title: "Waiting for spoken reply",
                    detail: "Answers read aloud appear here sentence by sentence. Click any sentence to replay from that spot."
                )
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            ForEach(store.displayedChunks) { chunk in
                                let isActive = isChunkActive(chunk)
                                Button {
                                    store.replay(utteranceId: store.displayedUtterance?.id, fromIndex: chunk.index)
                                } label: {
                                    HStack(alignment: .top, spacing: 8) {
                                        RoundedRectangle(cornerRadius: 2)
                                            .fill(isActive ? Color.blue : Color.clear)
                                            .frame(width: 3)
                                        Text(chunk.text)
                                            .font(.system(size: 12.5, weight: isActive ? .semibold : .regular))
                                            .foregroundStyle(isActive ? Color.primary : Color.secondary)
                                            .multilineTextAlignment(.leading)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                    .padding(.vertical, 6)
                                    .padding(.horizontal, 8)
                                    .background(
                                        isActive ? Color.blue.opacity(0.16) : Color.secondary.opacity(0.06),
                                        in: RoundedRectangle(cornerRadius: 7)
                                    )
                                }
                                .buttonStyle(.plain)
                                .id(chunk.index)
                                .help("Click to replay from this sentence")
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    .frame(height: 190)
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
        .padding(10)
        .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
    }

    private var infraStrip: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Circle()
                    .fill(store.lfmOnline ? .green : (store.lfmLoading ? .yellow : .gray))
                    .frame(width: 8, height: 8)
                VStack(alignment: .leading, spacing: 0) {
                    Text(lfmLabel)
                        .font(.system(size: 11, weight: .medium))
                    if let tps = store.lfmTokPerSec, store.lfmOnline {
                        Text(String(format: "%.1f tok/s", tps))
                            .font(.system(size: 10))
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Spacer()
            Button("Wake") { store.wakeLfm() }
                .buttonStyle(.bordered)
                .controlSize(.mini)
                .disabled(!store.connected || store.lfmOnline)
            Button("Stop") { store.stopLfm() }
                .buttonStyle(.bordered)
                .controlSize(.mini)
                .disabled(!store.connected || (!store.lfmOnline && !store.lfmLoading))

            Divider().frame(height: 18)

            HStack(spacing: 4) {
                Circle()
                    .fill(store.remote4090Online ? .green : .gray)
                    .frame(width: 7, height: 7)
                Text(store.remote4090Online ? "4090 on" : "4090 off")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 8))
    }

    private var footerRow: some View {
        HStack {
            Text(store.state?.speaking == true ? "Speaking now · click any line to jump" : "Click a line to replay from there")
                .font(.system(size: 10.5))
                .foregroundStyle(.secondary)
            Spacer()
            Button("Quit Watcher") {
                NSApplication.shared.terminate(nil)
            }
            .buttonStyle(.plain)
            .font(.system(size: 11))
            .foregroundStyle(.secondary)
        }
    }

    private func emptyState(icon: String, title: String, detail: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 20))
                .foregroundStyle(.secondary)
            Text(title)
                .font(.system(size: 12, weight: .semibold))
            Text(detail)
                .font(.system(size: 11))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .frame(height: 140)
        .padding(.horizontal, 8)
    }

    private var connectionSubtitle: String {
        if let err = store.lastError { return err }
        guard store.connected, let st = store.state else {
            return "Waiting for omfl session"
        }
        if st.speaking { return "Speaking aloud right now" }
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
        return "Spoken: \(roleLabel) · Thinking is NOT read"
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
        case .speaking: return Color(red: 0.36, green: 0.64, blue: 1.00)
        }
    }
}
