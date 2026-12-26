import Foundation

struct ActiveSessionPointer: Codable, Equatable {
    let pid: Int32
    let port: Int
    let token: String
    let cwd: String?
    let sessionId: String?
    let startedAt: Double?
}

struct SpeechChunkItem: Codable, Identifiable, Equatable {
    let index: Int
    let text: String
    let voice: String
    let durationMs: Int?

    var id: Int { index }
}

struct SpeechUtteranceItem: Codable, Identifiable, Equatable {
    let id: Int
    let timestamp: Double
    let role: String
    let speechMode: String
    let chunks: [SpeechChunkItem]
}

struct SpeechWatcherState: Codable, Equatable {
    let pid: Int32
    let port: Int
    let cwd: String?
    let sessionId: String?
    let updatedAt: Double?
    let speaking: Bool
    let muted: Bool
    let speed: Double
    let voice: String
    let speechMode: String
    let utteranceId: Int?
    let role: String
    let activeChunkIndex: Int
    let chunks: [SpeechChunkItem]
    let history: [SpeechUtteranceItem]
}

struct LfmMetricsPayload: Codable {
    struct Latest: Codable {
        let decode_tok_s: Double?
        let model: String?
    }
    struct Server: Codable {
        let loaded_model: String?
        let model_ready: Bool?
        let preload_in_progress: Bool?
    }
    let latest: Latest?
    let server: Server?
}

enum WatcherColorStatus: Equatable {
    case off      // Gray: no OMP session connected
    case error    // Red: unreachable/error
    case warn     // Yellow: OMP connected, LFM3 off/loading or muted
    case ready    // Green: OMP + LFM3 ready
    case speaking // Blue: speaking right now
}
