import AppKit
import Combine
import Foundation

@MainActor
final class WatcherStore: ObservableObject {
    @Published var connected: Bool = false
    @Published var state: SpeechWatcherState?
    @Published var selectedUtteranceId: Int?
    @Published var lastError: String?
    @Published var statusMessage: String?

    @Published var lfmOnline: Bool = false
    @Published var lfmLoading: Bool = false
    @Published var lfmTokPerSec: Double?
    @Published var remote4090Online: Bool = false

    @Published var isPinned: Bool = false
    @Published var isUiOpen: Bool = false
    @Published var wavePhase: Int = 0
    @Published var liveBubbleEnabled: Bool = UserDefaults.standard.object(forKey: "OMPWatcher.liveBubbleEnabled") as? Bool ?? true
    @Published var bubbleVisible: Bool = false

    private var pointer: ActiveSessionPointer?
    private var pollTask: Task<Void, Never>?
    private var lastInfraProbeAt: Date = .distantPast
    private var lastBubbleActivityAt: Date = .distantPast
    private var lastBubbleTextSeen: String = ""
    private var lastIconSignature: String = ""
    private let session: URLSession
    private let pointerURL: URL

    var onStatusChange: ((WatcherColorStatus) -> Void)?
    var onIconUpdate: ((WatcherColorStatus, Bool, Int) -> Void)?
    var onTogglePin: ((Bool) -> Void)?
    var onBubbleVisibilityChange: ((Bool) -> Void)?

    init() {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = 1.5
        cfg.timeoutIntervalForResource = 2.0
        cfg.waitsForConnectivity = false
        self.session = URLSession(configuration: cfg)
        self.pointerURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".omp/run/speech-watcher/active.json")
    }

    var isMuted: Bool {
        state?.muted == true
    }

    var isPaused: Bool {
        state?.paused == true
    }

    var liveBubbleText: String {
        state?.liveBubbleText ?? ""
    }

    var colorStatus: WatcherColorStatus {
        if lastError != nil {
            return .error
        }
        guard connected, let st = state else {
            return .off
        }
        if st.speaking {
            return .speaking
        }
        if st.thinkingTransforming == true {
            return .paraphrasing
        }
        if st.muted || st.paused == true || !lfmOnline || lfmLoading {
            return .warn
        }
        return .ready
    }

    var displayedUtterance: SpeechUtteranceItem? {
        guard let st = state else { return nil }
        if let selected = selectedUtteranceId,
           let match = st.history.first(where: { $0.id == selected }) {
            return match
        }
        if let activeId = st.utteranceId,
           let match = st.history.first(where: { $0.id == activeId }) {
            return match
        }
        return st.history.first
    }

    var displayedChunks: [SpeechChunkItem] {
        if let utt = displayedUtterance {
            return utt.chunks
        }
        return state?.chunks ?? []
    }

    func start() {
        guard pollTask == nil else { return }
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { break }
                await self.refreshTick()
                let delay = self.nextPollDelaySeconds()
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            }
        }
    }

    func stop() {
        pollTask?.cancel()
        pollTask = nil
    }

    func setUiVisible(_ visible: Bool) {
        isUiOpen = visible
        if visible {
            Task { await self.refreshTick(forceInfra: true) }
        }
    }

    func togglePin() {
        isPinned.toggle()
        onTogglePin?(isPinned)
        setUiVisible(isPinned || isUiOpen)
    }

    private func nextPollDelaySeconds() -> Double {
        let lowPower = ProcessInfo.processInfo.isLowPowerModeEnabled
        let active = (state?.speaking == true) || isUiOpen || isPinned
        if active {
            return lowPower ? 0.6 : 0.3
        }
        return lowPower ? 6.0 : 2.5
    }

    private func infraProbeIntervalSeconds() -> Double {
        ProcessInfo.processInfo.isLowPowerModeEnabled ? 12.0 : 5.0
    }

    private func loadPointer() -> ActiveSessionPointer? {
        guard let data = try? Data(contentsOf: pointerURL),
              let parsed = try? JSONDecoder().decode(ActiveSessionPointer.self, from: data) else {
            return nil
        }
        if parsed.pid <= 0 || parsed.port <= 0 || parsed.port > 65535 {
            return nil
        }
        // Check process is still alive (signal 0 never harms it).
        if kill(parsed.pid, 0) != 0 && errno == ESRCH {
            return nil
        }
        return parsed
    }

    func refreshTick(forceInfra: Bool = false) async {
        let loaded = loadPointer()
        self.pointer = loaded

        if let ptr = loaded {
            await fetchState(from: ptr)
        } else {
            if connected || state != nil {
                connected = false
                state = nil
                selectedUtteranceId = nil
            }
            lastError = nil
        }

        let now = Date()
        if forceInfra || now.timeIntervalSince(lastInfraProbeAt) >= infraProbeIntervalSeconds() {
            lastInfraProbeAt = now
            await probeInfra()
        }

        let animate = (colorStatus == .speaking || colorStatus == .paraphrasing || lfmLoading) && !ProcessInfo.processInfo.isLowPowerModeEnabled
        if animate {
            wavePhase = (wavePhase + 1) % 3
        } else if wavePhase != 0 {
            wavePhase = 0
        }

        updateBubbleVisibility()
        emitIconUpdate()
    }

    private func updateBubbleVisibility() {
        let text = (state?.liveBubbleText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty && (text != lastBubbleTextSeen || state?.liveStreaming == true || state?.speaking == true) {
            lastBubbleTextSeen = text
            lastBubbleActivityAt = Date()
        }
        let recent = Date().timeIntervalSince(lastBubbleActivityAt) < 6.0
        let shouldShow = liveBubbleEnabled && connected && !text.isEmpty &&
            (state?.liveStreaming == true || state?.speaking == true || recent)
        if shouldShow != bubbleVisible {
            bubbleVisible = shouldShow
            onBubbleVisibilityChange?(shouldShow)
        }
    }

    private func emitIconUpdate(force: Bool = false) {
        let status = colorStatus
        let muted = isMuted
        let paused = isPaused
        let animated = (status == .speaking || status == .paraphrasing || lfmLoading)
        let phase = animated ? wavePhase : 0
        let sig = "\(status)-\(muted)-\(paused)-\(phase)"
        if force || sig != lastIconSignature {
            lastIconSignature = sig
            onStatusChange?(status)
            onIconUpdate?(status, muted, phase)
        }
    }

    private func fetchState(from ptr: ActiveSessionPointer) async {
        guard let url = URL(string: "http://127.0.0.1:\(ptr.port)/state") else { return }
        do {
            let (data, response) = try await session.data(from: url)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
                connected = false
                lastError = "Bridge returned an unexpected status."
                return
            }
            let decoded = try JSONDecoder().decode(SpeechWatcherState.self, from: data)
            self.connected = true
            self.lastError = nil
            let prevUtteranceId = self.state?.utteranceId
            self.state = decoded
            // Follow newly started speech automatically unless user picked an older item while idle.
            if decoded.speaking || self.selectedUtteranceId == nil || prevUtteranceId != decoded.utteranceId {
                self.selectedUtteranceId = decoded.utteranceId
            }
        } catch {
            connected = false
            state = nil
            lastError = nil // Pointer may be stale while session restarts.
        }
    }

    private func probeInfra() async {
        let lfmTask = Task { () -> (online: Bool, loading: Bool, tps: Double?) in
            guard let url = URL(string: "http://127.0.0.1:18113/metrics") else {
                return (false, false, nil)
            }
            var req = URLRequest(url: url)
            req.timeoutInterval = 1.0
            do {
                let (data, resp) = try await session.data(for: req)
                guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
                      let metrics = try? JSONDecoder().decode(LfmMetricsPayload.self, from: data) else {
                    return (false, false, nil)
                }
                let ready = metrics.server?.model_ready ?? false
                let loading = metrics.server?.preload_in_progress ?? false
                let tps = metrics.latest?.decode_tok_s
                return (ready, loading && !ready, tps)
            } catch {
                return (false, false, nil)
            }
        }

        let remoteHealthURL = Self.resolveRemoteGpuHealthURL()
        let gpuTask = Task { () -> Bool in
            guard let url = remoteHealthURL else { return false }
            var req = URLRequest(url: url)
            req.timeoutInterval = 0.8
            do {
                let (_, resp) = try await session.data(for: req)
                return (resp as? HTTPURLResponse)?.statusCode == 200
            } catch {
                return false
            }
        }

        let lfmResult = await lfmTask.value
        let gpuResult = await gpuTask.value
        self.lfmOnline = lfmResult.online
        self.lfmLoading = lfmResult.loading
        self.lfmTokPerSec = lfmResult.tps
        self.remote4090Online = gpuResult
    }

    private func postControl(_ path: String, body: [String: Any] = [:]) async -> Bool {
        guard let ptr = pointer ?? loadPointer(),
              let url = URL(string: "http://127.0.0.1:\(ptr.port)\(path)") else {
            statusMessage = "Start or restart ompl to connect."
            return false
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(ptr.token, forHTTPHeaderField: "X-OMP-Token")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        do {
            let (data, resp) = try await session.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                lastError = "Control command failed."
                return false
            }
            if let decoded = try? JSONDecoder().decode(SpeechWatcherState.self, from: data) {
                self.state = decoded
                self.connected = true
                self.lastError = nil
            }
            onStatusChange?(colorStatus)
            emitIconUpdate()
            return true
        } catch {
            lastError = "Could not reach OMP session."
            return false
        }
    }

    func stopSpeech() {
        Task {
            statusMessage = nil
            _ = await postControl("/stop")
        }
    }

    func rewindOneSentence() {
        Task {
            statusMessage = nil
            let ok = await postControl("/rewind", body: ["steps": 1])
            if !ok { statusMessage = "Nothing to rewind yet." }
        }
    }

    func replay(utteranceId: Int? = nil, fromIndex: Int = 0) {
        Task {
            statusMessage = nil
            var payload: [String: Any] = ["fromIndex": fromIndex]
            if let uid = utteranceId ?? selectedUtteranceId ?? state?.utteranceId {
                payload["utteranceId"] = uid
            }
            let ok = await postControl("/replay", body: payload)
            if !ok { statusMessage = "Nothing to replay yet." }
        }
    }

    func toggleMute() {
        let next = !(state?.muted ?? false)
        Task {
            statusMessage = next ? "Voice muted." : "Voice unmuted."
            _ = await postControl("/mute", body: ["muted": next])
        }
    }

    func togglePause() {
        let next = !(state?.paused ?? false)
        Task {
            statusMessage = next ? "Narration paused." : "Resuming narration."
            _ = await postControl("/pause", body: ["paused": next])
        }
    }

    func seek(deltaSeconds: Double) {
        let label = deltaSeconds < 0 ? "Rewound \(Int(abs(deltaSeconds)))s." : "Skipped ahead \(Int(deltaSeconds))s."
        Task {
            let ok = await postControl("/seek", body: ["deltaSeconds": deltaSeconds])
            statusMessage = ok ? label : "Nothing to seek yet."
        }
    }

    func setSpeed(_ speed: Double) {
        Task {
            statusMessage = String(format: "Speed set to %.2fx.", speed)
            _ = await postControl("/speed", body: ["speed": speed])
        }
    }

    func wakeLfm() {
        Task {
            statusMessage = "Waking LFM3…"
            let ok = await postControl("/lfm/wake")
            statusMessage = ok ? "LFM3 wake requested." : "Open ompl first to wake LFM3."
            await probeInfra()
            emitIconUpdate()
        }
    }

    func stopLfm() {
        Task {
            statusMessage = "Stopping LFM3…"
            _ = await postControl("/lfm/stop")
            statusMessage = "LFM3 stopped."
            await probeInfra()
            emitIconUpdate()
        }
    }

    func toggleLiveBubble() {
        liveBubbleEnabled.toggle()
        UserDefaults.standard.set(liveBubbleEnabled, forKey: "OMPWatcher.liveBubbleEnabled")
        updateBubbleVisibility()
    }

    func updateVoiceConfig(
        voiceMode: String? = nil,
        voiceSingle: String? = nil,
        voiceNotify: String? = nil,
        voiceExplain: String? = nil,
        voiceAlert: String? = nil,
        thinkingTransformEnabled: Bool? = nil
    ) {
        var body: [String: Any] = [:]
        if let voiceMode { body["voiceMode"] = voiceMode }
        if let voiceSingle { body["voiceSingle"] = voiceSingle }
        if let voiceNotify { body["voiceNotify"] = voiceNotify }
        if let voiceExplain { body["voiceExplain"] = voiceExplain }
        if let voiceAlert { body["voiceAlert"] = voiceAlert }
        if let thinkingTransformEnabled { body["thinkingTransformEnabled"] = thinkingTransformEnabled }
        guard !body.isEmpty else { return }
        Task {
            _ = await postControl("/voice-config", body: body)
        }
    }

    func previewVoice(_ voice: String, role: String? = nil) {
        guard !voice.isEmpty else { return }
        var body: [String: Any] = ["voice": voice]
        if let role { body["role"] = role }
        Task {
            statusMessage = "Previewing \(voice)…"
            _ = await postControl("/voice-preview", body: body)
        }
    }

    func launchAgentMode(_ mode: String) {
        let cmd: String
        let label: String
        switch mode {
        case "pm":
            cmd = "ompl pm"
            label = "Project Manager"
        case "raw":
            cmd = "ompl raw"
            label = "Direct Vibe"
        default:
            cmd = "ompl"
            label = "Coordinator"
        }
        statusMessage = "Opening \(label) in Terminal…"
        let script = """
        tell application "Terminal"
            activate
            do script "\(cmd)"
        end tell
        """
        var errorInfo: NSDictionary?
        if let appleScript = NSAppleScript(source: script) {
            appleScript.executeAndReturnError(&errorInfo)
        }
        if errorInfo != nil {
            statusMessage = "Run '\(cmd)' in Terminal."
        }
    }

    nonisolated private static func resolveRemoteGpuHealthURL() -> URL? {
        if let env = ProcessInfo.processInfo.environment["OMP_REMOTE_GPU_HEALTH_URL"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !env.isEmpty {
            return URL(string: env)
        }

        let modelsURL = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".omp/agent/models.yml")
        guard let content = try? String(contentsOf: modelsURL, encoding: .utf8) else {
            return nil
        }

        var inNinfer = false
        var ninferIndent = 0

        for rawLine in content.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) {
            let line = String(rawLine)
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty || trimmed.hasPrefix("#") {
                continue
            }

            let indent = line.prefix(while: { $0 == " " || $0 == "\t" }).count

            if !inNinfer {
                if trimmed == "ninfer:" {
                    inNinfer = true
                    ninferIndent = indent
                }
                continue
            }

            if indent <= ninferIndent {
                break
            }

            if trimmed.hasPrefix("baseUrl:") {
                var value = trimmed.dropFirst("baseUrl:".count)
                    .trimmingCharacters(in: .whitespaces)
                if let commentRange = value.range(of: " #") {
                    value = String(value[..<commentRange.lowerBound])
                        .trimmingCharacters(in: .whitespaces)
                }
                value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
                while value.hasSuffix("/") {
                    value.removeLast()
                }
                if value.hasSuffix("/v1") {
                    value.removeLast(3)
                }
                while value.hasSuffix("/") {
                    value.removeLast()
                }
                guard !value.isEmpty else { return nil }
                return URL(string: "\(value)/health")
            }
        }

        return nil
    }
}
