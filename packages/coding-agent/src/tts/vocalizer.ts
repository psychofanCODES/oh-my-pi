/**
 * Streaming assistant speech-vocalization.
 *
 * The vocalizer turns the assistant's STREAMING output into spoken audio as a
 * side effect of the normal turn. Two pipelines share the synthesis/playback
 * tail:
 *
 * - Mechanical (default): deltas run through a {@link SpeakableStream} — which
 *   drops code/tables/markup, speaks link labels and URL hosts, and cuts
 *   speakable segments the moment a boundary appears — and each ready segment
 *   is pushed to the TTS worker.
 * - Enhanced (`speech.enhanced`, requires a session-wired
 *   {@link SpeechEnhancer}): deltas accumulate into fence-aware markdown
 *   blocks; each block (small ones coalesced) is rewritten into natural spoken
 *   prose by the tiny/smol model — at most {@link MAX_REWRITES_IN_FLIGHT}
 *   completions in flight, results pushed strictly in order — then segmented
 *   by the same {@link SpeakableStream} as a safety net. A failed or timed-out
 *   rewrite falls back to mechanical cleanup of the raw block, so speech never
 *   blocks on the model.
 *
 * In both modes the synthesis session (worker, player) opens lazily on the
 * first speakable segment, and an idle timer speaks buffered text when
 * generation stalls (tool call, thinking block). The session is local Phonon
 * streaming unless `speech.cloud` is on and the speech role chain starts with
 * an explicitly configured cloud model, which then synthesizes each segment as WAV
 * ({@link createCloudSpeechStream}). One
 * {@link StreamingAudioPlayer} per utterance plays chunks back gaplessly;
 * utterance playback is chained so sequential utterances never overlap.
 *
 * Overspeech control:
 * - {@link clear} stops playback instantly (kills every live player) and
 *   aborts in-flight synthesis and rewrites — wired to a new turn, an
 *   Esc/Ctrl+C interrupt, and a sent message.
 * - {@link duck}/{@link unduck} lower/restore the volume while the user is
 *   speaking (push-to-talk), so the assistant doesn't talk over them.
 *
 * Errors are swallowed (debug-logged) so a synthesis or playback failure never
 * throws into the turn. A process-level singleton ({@link vocalizer}) is shared
 * by the event controller (streaming deltas) and the ask tool (spoken
 * questions); the event controller wires the per-session model source and
 * enhancer via {@link Vocalizer.setModelSource} and {@link Vocalizer.setEnhancer}.
 */
import type { Api, ApiKeyResolver, Model } from "@oh-my-pi/pi-ai";
import { isSpeechApi, speechModelSupportsFormat } from "@oh-my-pi/pi-ai/speech";
import type { ModelBrowserRegistry } from "../modes/view-model/overlays/model-browser";
import { logger } from "@oh-my-pi/pi-utils";
import { cfgOffline } from "../config/auxiliary-model-policy";
import { resolveRoleChain } from "../config/model-resolver";
import { roleCandidatePool } from "../config/model-roles";
import { type Settings, settings } from "../config/settings";
import { createCloudSpeechStream } from "./cloud-stream";
import { DEFAULT_TTS_VOICE, TTS_LOCAL_MODELS, TTS_LOCAL_VOICES } from "./models";
import { SpeakableStream } from "./speakable";
import { BlockAccumulator, type SpeechEnhancer } from "./speech-enhancer";
import { createStreamingPlayer, DUCK_GAIN } from "./streaming-player";
import { type TtsStreamHandle, ttsClient } from "./tts-client";

import { isSafeVoiceStem } from "../custom/custom-voices";
import { resolveDynamicVoice, type SpeechCategory } from "../custom/voice-router";
import {
	cfgSpeechCloud,
	cfgSpeechEnabled,
	cfgSpeechEnhanced,
	cfgSpeechMode,
	cfgSpeechSpeed,
	cfgSpeechVoice,
	cfgTtsLocalSpeed,
} from "./settings";

/** Quiet time on the delta stream before the buffered partial is spoken. */
const IDLE_FLUSH_MS = 1000;
/** Coalesce completed blocks until this many chars before one rewrite call. */
const COALESCE_MIN_CHARS = 400;
/** Bounded rewrite concurrency across utterances. */
const MAX_REWRITES_IN_FLIGHT = 2;
/** Skip LLM rewrite for overflow blocks once this many blocks are already waiting. */
const MAX_REWRITE_BACKLOG = 2;
/** Recent utterances kept in memory for menu-bar replay/rewind. */
const MAX_HISTORY_UTTERANCES = 8;

export type SpeechUtteranceRole = "answer" | "notify" | "alert";

export interface SpeechChunkRecord {
	index: number;
	text: string;
	voice: string;
	durationMs?: number;
}

export interface SpeechUtteranceRecord {
	id: number;
	timestamp: number;
	role: SpeechUtteranceRole;
	speechMode: string;
	chunks: SpeechChunkRecord[];
}

export interface SpeechWatcherSnapshot {
	speaking: boolean;
	paused: boolean;
	muted: boolean;
	speed: number;
	voice: string;
	speechMode: string;
	utteranceId: number | null;
	role: SpeechUtteranceRole;
	activeChunkIndex: number;
	chunks: SpeechChunkRecord[];
	history: SpeechUtteranceRecord[];
	liveBubbleText: string;
	liveStreaming: boolean;
}

const LIVE_BUBBLE_MAX_CHARS = 280;
const LIVE_BUBBLE_BUFFER_MAX = 4000;

/** Clean streamed markdown and extract the last 1–2 readable sentences for the floating bubble. */
export function extractLastTwoSentences(raw: string): string {
	const stripped = raw
		.replace(/```[\s\S]*?(?:```|$)/g, " ")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
		.replace(/^#{1,6}\s+/gm, "")
		.replace(/^\s*[:]{3,}[^\n]*$/gm, " ")
		.replace(/[*_~>|]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (!stripped) return "";
	const sentences = stripped
		.split(/(?<=[.!?])\s+/)
		.map(s => s.trim())
		.filter(s => s.length > 0);
	const picked = sentences.length >= 2 ? sentences.slice(-2).join(" ") : stripped;
	if (picked.length <= LIVE_BUBBLE_MAX_CHARS) return picked;
	return `…${picked.slice(-(LIVE_BUBBLE_MAX_CHARS - 1)).trimStart()}`;
}

/**
 * How long a cloud speech model that failed permanently (missing key, 4xx) is
 * skipped. Bounded rather than session-long so a fixed key or `models.yml` takes
 * effect without a restart, while a broken model costs one request per window.
 */
const CLOUD_FAILURE_COOLDOWN_MS = 5 * 60_000;

/** Registry surface the vocalizer resolves the speech role and cloud credentials through. */
export interface VocalizerRegistry extends ModelBrowserRegistry {
	resolver(model: Model<Api>, sessionId?: string): ApiKeyResolver;
}

export interface VocalizerModelSource {
	settings: Settings;
	registry: VocalizerRegistry;
	getSessionProvider?: () => string | undefined;
	/** Session whose credential affinity cloud synthesis uses. */
	getSessionId?: () => string | undefined;
}

/** Resolve the first speech-role candidate that the local streaming worker can run. */
export function resolveLocalSpeechModelId(source: VocalizerModelSource): string {
	return (
		resolveVocalizerSpeechChain(source).find(model => model.api === "local-inference")?.id ?? TTS_LOCAL_MODELS[0].key
	);
}

/**
 * Speech-role candidates the vocalizer can play, in chain order: local models,
 * plus (with `speech.cloud` on) explicitly configured cloud speech models that
 * return WAV. With `speech.cloud` off, or for unconfigured cloud defaults,
 * speech stays on-device. `models.offline` admits only the session provider's
 * models, as for {@link resolveLocalSpeechModelId}.
 */
export function resolveVocalizerSpeechChain(source: VocalizerModelSource): Model<Api>[] {
	const pool = roleCandidatePool("speech", source.settings, source.registry);
	const allowCloud = cfgSpeechCloud.get(source.settings);
	const offline = cfgOffline.get(source.settings);
	return resolveRoleChain("speech", source.settings, pool)
		.filter(
			({ model, explicit }) =>
				(!offline || model.provider === source.getSessionProvider?.()) &&
				(model.api === "local-inference" ||
					(explicit && allowCloud && isSpeechApi(model.api) && speechModelSupportsFormat(model, "wav"))),
		)
		.map(candidate => candidate.model);
}

export interface VocalizerPlayer {
	start(sampleRate: number): void;
	write(pcm: Float32Array): void;
	setGain(gain: number): void;
	end(): Promise<void>;
	stop(): void;
}

/**
 * State of one enhanced-mode utterance. Detached from the vocalizer at
 * {@link Vocalizer.flush} so in-flight rewrites finish and the session closes
 * after the last ordered push, even while the next utterance streams.
 */
interface EnhancedUtterance {
	blocks: BlockAccumulator;
	/** Segments the (rewritten) prose; also the safety net for leaked markup. */
	speakable: SpeakableStream;
	/** Completed blocks held back for coalescing into one rewrite call. */
	pending: string[];
	pendingChars: number;
	/** First rewrite skips coalescing for fast time-to-first-audio. */
	dispatchedFirst: boolean;
	/** FIFO chain that pushes rewrite results in block order. */
	order: Promise<void>;
	handle: TtsStreamHandle | null;
	/** Transcript record shown and controlled by the menu-bar watcher. */
	record: SpeechUtteranceRecord;
	/** Aborted by {@link Vocalizer.clear} (current or detached); gates every deferred step. */
	abort: AbortController;
}

export class Vocalizer {
	/** Mechanical mode: open stream session for the current utterance. */
	#handle: TtsStreamHandle | null = null;
	/** Mechanical mode: markdown → segment transform for the current utterance. */
	#speakable: SpeakableStream | null = null;
	/** Enhanced mode: the utterance currently receiving deltas. */
	#enhanced: EnhancedUtterance | null = null;
	/** Per-session rewrite service; wired by the event controller, null elsewhere. */
	#enhancer: SpeechEnhancer | null = null;
	/** Live per-session settings and registry used to resolve the speech role. */
	#modelSource: VocalizerModelSource | null = null;
	/** Cloud speech models (`provider/id`) that failed permanently, mapped to when they may be tried again. */
	#cloudCooldowns = new Map<string, number>();
	/** Fires when the delta stream goes quiet mid-sentence; speaks the partial. */
	#idleTimer: NodeJS.Timeout | null = null;
	/** Abort controllers of every not-yet-finished utterance; all aborted on {@link clear}. */
	#liveAborts = new Set<AbortController>();
	/** Players of every not-yet-finished utterance; ducked together, stopped on {@link clear}. */
	#livePlayers = new Set<VocalizerPlayer>();
	/** Serialized playback chain across utterances; awaited by {@link idle}. */
	#chain: Promise<void> = Promise.resolve();
	/** Whether the user is currently speaking; new sessions open ducked. */
	#ducked = false;
	/** Active scopes that suppress local TTS while another speech surface owns audio. */
	#suspensions = 0;
	/** User mute toggle from the menu-bar watcher. */
	#muted = false;
	/** User pause state and resume cursor (utterance ID + chunk index). */
	#paused = false;
	#pausedTarget: { utteranceId: number; chunkIndex: number } | null = null;
	/** Monotonic ID for spoken utterances tracked in history. */
	#utteranceSeq = 0;
	/** Recent utterances kept for transcript display and replay/rewind. */
	#history: SpeechUtteranceRecord[] = [];
	/** Record for the active mechanical-mode utterance. */
	#mechanicalRecord: SpeechUtteranceRecord | null = null;
	/** ID of the utterance currently selected/playing in the watcher. */
	#activeRecordId: number | null = null;
	/** Chunk index currently being played aloud (-1 when idle). */
	#activeChunkIndex = -1;
	/** Timers advancing `#activeChunkIndex` in sync with buffered audio duration. */
	#chunkTimers = new Set<NodeJS.Timeout>();
	/** Live visual caption buffer feeding the always-on-top 70% subtitle bubble even when muted. */
	#liveStreamBuffer = "";
	#liveStreaming = false;
	#liveResetNext = true;
	/** Available rewrite slots; blocks queue when exhausted. */
	#rewriteSlots = MAX_REWRITES_IN_FLIGHT;
	#slotWaiters: Array<() => void> = [];
	#createPlayer: () => VocalizerPlayer;

	constructor(createPlayer: () => VocalizerPlayer = createStreamingPlayer) {
		this.#createPlayer = createPlayer;
	}

	/** Wire (or drop) the per-session enhanced-rewrite service. */
	setEnhancer(enhancer: SpeechEnhancer | null): void {
		this.#enhancer = enhancer;
	}

	/** Wire (or drop) the live per-session model source that resolves the speech role. */
	setModelSource(source: VocalizerModelSource | null): void {
		this.clear();
		this.#modelSource = source;
		this.#cloudCooldowns.clear();
	}

	/** Stop any active local synthesis when the session provider no longer permits it. */
	enforceProviderPolicy(): boolean {
		const source = this.#modelSource;
		if (cfgOffline.get(source?.settings ?? settings) && source?.getSessionProvider?.() !== "local") {
			this.clear();
			return false;
		}
		return true;
	}

	/**
	 * Suppress new vocalization until the returned idempotent release function runs.
	 * Existing synthesis and playback stop immediately; nested scopes release independently.
	 */
	suspend(): () => void {
		this.#suspensions += 1;
		this.clear();
		let released = false;
		return () => {
			if (released) return;
			released = true;
			this.#suspensions = Math.max(0, this.#suspensions - 1);
		};
	}

	/**
	 * Stream a delta of assistant text into the pipeline. No-op when
	 * vocalization is disabled. The synthesis session (worker, player) is only
	 * opened once the first speakable segment exists, so a reply that
	 * normalizes to silence (pure code, tables, URLs) costs nothing. The
	 * trailing partial is flushed by {@link flush} or the idle timer. The
	 * pipeline (enhanced vs mechanical) is latched per utterance.
	 */
	pushDelta(text: string): void {
		const speechSettings = this.#modelSource?.settings ?? settings;
		if (!this.enforceProviderPolicy() || this.#suspensions > 0 || this.#muted || !cfgSpeechEnabled.get(speechSettings)) {
			return;
		}
		if (!text) return;
		this.#paused = false;
		this.#pausedTarget = null;
		if (this.#enhanced || (!this.#speakable && this.#enhancer && cfgSpeechEnhanced.get(speechSettings))) {
			this.#pushEnhanced(text);
			return;
		}
		this.#speakable ??= new SpeakableStream();
		const speakable = this.#speakable;
		this.#pushSegments(speakable.push(text));
		this.#armIdle(() => {
			if (this.#speakable !== speakable) return;
			this.#pushSegments(speakable.flushIdle());
		});
	}

	/**
	 * Close the current input stream (call at message/turn end). Drains the
	 * trailing partial as final segments; in enhanced mode the session ends
	 * only after the last in-flight rewrite has pushed, while the next
	 * utterance may already be streaming.
	 */
	flush(): void {
		if (!this.enforceProviderPolicy()) return;
		this.#clearIdleTimer();
		const utterance = this.#enhanced;
		if (utterance) {
			this.#enhanced = null;
			const last = utterance.blocks.flush();
			if (last !== null) {
				utterance.pending.push(last);
				utterance.pendingChars += last.length;
			}
			this.#dispatchPending(utterance);
			utterance.order = utterance.order.then(() => {
				if (utterance.abort.signal.aborted) return;
				utterance.handle?.end();
				// A rewrite-only utterance (nothing speakable, no session) has no
				// playback teardown to reap its abort controller — do it here.
				if (!utterance.handle) this.#liveAborts.delete(utterance.abort);
			});
			return;
		}
		const speakable = this.#speakable;
		this.#speakable = null;
		if (speakable) this.#pushSegments(speakable.flush());
		this.#handle?.end();
		this.#handle = null;
		this.#mechanicalRecord = null;
	}

	/**
	 * Speak a complete piece of text in one shot (ask questions, yield-mode final
	 * message, turn errors): stream it in and immediately close the input. No-op when disabled.
	 */
	speak(text: string, options?: { category?: SpeechCategory }): void {
		const prev = this.#pendingCategory;
		if (options?.category) this.#pendingCategory = options.category;
		try {
			this.pushDelta(text);
			this.flush();
		} finally {
			this.#pendingCategory = prev;
		}
	}

	/** Explicit category hint applied only during the current `speak()` call. */
	#pendingCategory: SpeechCategory | undefined;

	/**
	 * Interrupt and drop every utterance, killing in-flight playback, synthesis,
	 * and rewrites (new turn / user message / Esc interrupt). Audio stops at once.
	 */
	clear(): void {
		this.#clearIdleTimer();
		this.#clearChunkTimers();
		this.#activeChunkIndex = -1;
		this.#enhanced = null;
		this.#speakable = null;
		this.#handle = null;
		this.#mechanicalRecord = null;
		for (const abort of this.#liveAborts) abort.abort();
		this.#liveAborts.clear();
		for (const player of this.#livePlayers) player.stop();
		this.#livePlayers.clear();
	}

	/** Append live assistant text deltas for the always-on-top 2-sentence subtitle bubble. */
	pushLiveCaptionDelta(delta: string): void {
		if (!delta) return;
		if (this.#liveResetNext) {
			this.#liveStreamBuffer = "";
			this.#liveResetNext = false;
		}
		this.#liveStreaming = true;
		this.#liveStreamBuffer += delta;
		if (this.#liveStreamBuffer.length > LIVE_BUBBLE_BUFFER_MAX) {
			this.#liveStreamBuffer = this.#liveStreamBuffer.slice(-LIVE_BUBBLE_BUFFER_MAX);
		}
	}

	/** Mark the live assistant text stream finished (keeps last 2 sentences visible briefly). */
	finishLiveCaption(): void {
		this.#liveStreaming = false;
		this.#liveResetNext = true;
	}

	/** Play a short instant sample of `voice` (bypasses mute and LFM3 rewriting). */
	previewVoice(voice: string, role?: SpeechCategory): boolean {
		const trimmed = voice.trim();
		if (!trimmed) return false;
		const builtIn = TTS_LOCAL_VOICES.some(v => v.id.toLowerCase() === trimmed.toLowerCase());
		if (!builtIn && !isSafeVoiceStem(trimmed)) return false;
		const roleText =
			role === "alert"
				? "ready for alerts and warnings"
				: role === "notify"
					? "ready for short confirmations"
					: role === "explain"
						? "ready for explanations and walkthroughs"
						: "ready to narrate your replies";
		const sample = `Hi David, this is ${trimmed}, ${roleText}.`;
		this.clear();
		const record = this.#createUtteranceRecord(role);
		this.#recordChunk(record, sample, trimmed);
		this.#activeRecordId = record.id;
		this.#activeChunkIndex = 0;
		const abort = new AbortController();
		this.#liveAborts.add(abort);
		const handle = this.#openSession(abort, record, 0);
		handle.push(sample, trimmed);
		handle.end();
		return true;
	}

	/** Snapshot of current speech state and recent utterances for the menu-bar watcher. */
	getWatcherSnapshot(): SpeechWatcherSnapshot {
		const speechSettings = this.#modelSource?.settings ?? settings;
		const record =
			(this.#activeRecordId !== null ? this.#history.find(item => item.id === this.#activeRecordId) : undefined) ??
			this.#history.at(-1);
		const lastChunkVoice =
			(this.#activeChunkIndex >= 0 ? record?.chunks[this.#activeChunkIndex]?.voice : undefined) ??
			record?.chunks.at(-1)?.voice;
		const defaultVoice = cfgSpeechVoice.get(speechSettings) || DEFAULT_TTS_VOICE;
		const spokenFallback = record ? record.chunks.slice(-2).map(c => c.text).join(" ") : "";
		const liveBubbleText = extractLastTwoSentences(this.#liveStreamBuffer || spokenFallback);
		return {
			speaking: this.isSpeaking(),
			paused: this.#paused,
			muted: this.#muted,
			speed: cfgSpeechSpeed.get(speechSettings),
			voice: lastChunkVoice ?? resolveDynamicVoice("", speechSettings, defaultVoice),
			speechMode: cfgSpeechMode.get(speechSettings),
			utteranceId: record?.id ?? null,
			role: record?.role ?? "answer",
			activeChunkIndex: this.#activeChunkIndex,
			chunks: record ? record.chunks.map(chunk => ({ ...chunk })) : [],
			history: [...this.#history]
				.reverse()
				.map(item => ({ ...item, chunks: item.chunks.map(chunk => ({ ...chunk })) })),
			liveBubbleText,
			liveStreaming: this.#liveStreaming,
		};
	}

	/** Toggle mute; muting stops active playback immediately. */
	setMuted(muted: boolean): boolean {
		this.#muted = muted;
		if (muted) {
			this.#paused = false;
			this.#pausedTarget = null;
			this.clear();
		}
		return this.#muted;
	}

	/** Pause playback while remembering the exact utterance/sentence cursor for resume. */
	pause(): boolean {
		const target =
			(this.#activeRecordId !== null
				? this.#history.find(item => item.id === this.#activeRecordId && item.chunks.length > 0)
				: undefined) ?? [...this.#history].reverse().find(item => item.chunks.length > 0);
		if (target) {
			const chunkIndex = Math.max(
				0,
				Math.min(this.#activeChunkIndex >= 0 ? this.#activeChunkIndex : 0, target.chunks.length - 1),
			);
			this.#pausedTarget = { utteranceId: target.id, chunkIndex };
		}
		this.#paused = true;
		this.clear();
		return true;
	}

	/** Resume playback from the paused utterance/sentence cursor (or latest reply). */
	resume(): boolean {
		const saved = this.#pausedTarget;
		this.#paused = false;
		this.#pausedTarget = null;
		if (saved) {
			return this.replay({ utteranceId: saved.utteranceId, fromIndex: saved.chunkIndex });
		}
		return this.replay({ fromIndex: 0 });
	}

	/** Set explicit pause state (true = pause, false = resume). */
	setPaused(paused: boolean): boolean {
		if (paused) {
			this.pause();
			return this.#paused;
		}
		this.resume();
		return this.#paused;
	}

	/** Seek backward/forward approximately `deltaSeconds` across spoken sentence chunks. */
	seekSeconds(deltaSeconds: number): boolean {
		const preferredId = this.#activeRecordId ?? this.#pausedTarget?.utteranceId ?? null;
		const target =
			(preferredId !== null
				? this.#history.find(item => item.id === preferredId && item.chunks.length > 0)
				: undefined) ?? [...this.#history].reverse().find(item => item.chunks.length > 0);
		if (!target || target.chunks.length === 0 || !Number.isFinite(deltaSeconds) || deltaSeconds === 0) return false;

		const baseIndex = Math.max(
			0,
			Math.min(
				this.#activeChunkIndex >= 0
					? this.#activeChunkIndex
					: (this.#pausedTarget?.chunkIndex ?? target.chunks.length - 1),
				target.chunks.length - 1,
			),
		);
		const targetMs = Math.abs(deltaSeconds) * 1000;
		const step = deltaSeconds < 0 ? -1 : 1;
		let idx = baseIndex;
		let accumulatedMs = 0;

		while (idx + step >= 0 && idx + step < target.chunks.length) {
			idx += step;
			const chunk = target.chunks[idx]!;
			const estMs = chunk.durationMs ?? Math.max(1200, Math.round(chunk.text.length * 65));
			accumulatedMs += estMs;
			if (accumulatedMs >= targetMs) break;
		}

		if (this.#paused) {
			this.#pausedTarget = { utteranceId: target.id, chunkIndex: idx };
			this.#activeRecordId = target.id;
			this.#activeChunkIndex = idx;
			return true;
		}
		return this.replay({ utteranceId: target.id, fromIndex: idx });
	}

	/** Replay a recorded utterance (or slice starting at `fromIndex`) without re-running LFM3 rewriting. */
	replay(options?: { utteranceId?: number; fromIndex?: number }): boolean {
		const target =
			options?.utteranceId !== undefined
				? this.#history.find(item => item.id === options.utteranceId && item.chunks.length > 0)
				: [...this.#history].reverse().find(item => item.chunks.length > 0);
		if (!target || target.chunks.length === 0) return false;
		const startIndex = Math.max(0, Math.min(Math.floor(options?.fromIndex ?? 0), target.chunks.length - 1));
		const slice = target.chunks.slice(startIndex);
		this.#paused = false;
		this.#pausedTarget = null;
		this.clear();
		this.#activeRecordId = target.id;
		this.#activeChunkIndex = startIndex;
		const abort = new AbortController();
		this.#liveAborts.add(abort);
		const handle = this.#openSession(abort, target, startIndex);
		for (const chunk of slice) handle.push(chunk.text, chunk.voice);
		handle.end();
		return true;
	}

	/** Step back by `steps` sentences/chunks in the current or latest spoken reply and replay from there. */
	rewind(steps = 1): boolean {
		const target =
			(this.#activeRecordId !== null
				? this.#history.find(item => item.id === this.#activeRecordId && item.chunks.length > 0)
				: undefined) ?? [...this.#history].reverse().find(item => item.chunks.length > 0);
		if (!target || target.chunks.length === 0) return false;
		const baseIndex = this.#activeChunkIndex >= 0 ? this.#activeChunkIndex : target.chunks.length - 1;
		const fromIndex = Math.max(0, baseIndex - Math.max(1, Math.floor(steps)));
		return this.replay({ utteranceId: target.id, fromIndex });
	}

	/** Update both speech and local TTS speeds (clamped to the worker's 0.8–1.3 range). */
	setSpeed(speed: number): number {
		const clamped = Math.round(Math.min(1.3, Math.max(0.8, speed)) * 100) / 100;
		const speechSettings = this.#modelSource?.settings ?? settings;
		cfgSpeechSpeed.set(speechSettings, clamped);
		cfgTtsLocalSpeed.set(speechSettings, clamped);
		return clamped;
	}

	/**
	 * True while any utterance is still audible or synthesizing — a live
	 * player, an unfinished stream handle, or an in-flight rewrite is enough.
	 * Callers (Esc handler) treat this as the "silence me" signal.
	 */
	isSpeaking(): boolean {
		return this.#livePlayers.size > 0 || this.#liveAborts.size > 0 || this.#handle !== null;
	}

	/** Lower the volume while the user is speaking (push-to-talk), so speech doesn't drown them out. */
	duck(): void {
		this.#ducked = true;
		for (const player of this.#livePlayers) player.setGain(DUCK_GAIN);
	}

	/** Restore full volume once the user stops speaking. */
	unduck(): void {
		this.#ducked = false;
		for (const player of this.#livePlayers) player.setGain(1);
	}

	/** Resolve once the playback chain has drained (tests / shutdown). */
	idle(): Promise<void> {
		return this.#chain;
	}

	// --- Enhanced pipeline ---------------------------------------------------

	#pushEnhanced(text: string): void {
		if (!this.#enhanced) this.#enhanced = this.#newEnhancedUtterance();
		const utterance = this.#enhanced;
		for (const block of utterance.blocks.push(text)) {
			utterance.pending.push(block);
			utterance.pendingChars += block.length;
			// The first rewrite dispatches immediately for fast first audio;
			// later blocks coalesce so a heading and its list cost one call.
			if (!utterance.dispatchedFirst || utterance.pendingChars >= COALESCE_MIN_CHARS) {
				this.#dispatchPending(utterance);
			}
		}
		this.#armIdle(() => {
			if (this.#enhanced !== utterance) return;
			const partial = utterance.blocks.flushPartial();
			if (partial !== null) {
				utterance.pending.push(partial);
				utterance.pendingChars += partial.length;
			}
			this.#dispatchPending(utterance);
		});
	}

	#newEnhancedUtterance(): EnhancedUtterance {
		const abort = new AbortController();
		this.#liveAborts.add(abort);
		const record = this.#createUtteranceRecord(this.#pendingCategory);
		return {
			blocks: new BlockAccumulator(),
			speakable: new SpeakableStream(),
			pending: [],
			pendingChars: 0,
			dispatchedFirst: false,
			order: Promise.resolve(),
			handle: null,
			record,
			abort,
		};
	}

	#createUtteranceRecord(category?: SpeechCategory): SpeechUtteranceRecord {
		const speechSettings = this.#modelSource?.settings ?? settings;
		const role: SpeechUtteranceRole = category === "alert" ? "alert" : category === "notify" ? "notify" : "answer";
		const record: SpeechUtteranceRecord = {
			id: ++this.#utteranceSeq,
			timestamp: Date.now(),
			role,
			speechMode: cfgSpeechMode.get(speechSettings),
			chunks: [],
		};
		this.#history.push(record);
		if (this.#history.length > MAX_HISTORY_UTTERANCES) {
			this.#history.splice(0, this.#history.length - MAX_HISTORY_UTTERANCES);
		}
		this.#activeRecordId = record.id;
		return record;
	}

	#recordChunk(record: SpeechUtteranceRecord, text: string, voice: string): void {
		record.chunks.push({ index: record.chunks.length, text, voice });
	}

	#clearChunkTimers(): void {
		for (const timer of this.#chunkTimers) clearTimeout(timer);
		this.#chunkTimers.clear();
	}

	/**
	 * Send the coalesced pending blocks to the rewriter and chain the ordered
	 * push of the result. The completion runs concurrently (bounded by the
	 * slot pool); only the push into the synthesizer is serialized, so block
	 * N+1's rewrite overlaps block N's synthesis.
	 */
	#dispatchPending(utterance: EnhancedUtterance): void {
		if (utterance.pending.length === 0) return;
		const block = utterance.pending.join("\n\n");
		const category = this.#pendingCategory;
		utterance.pending = [];
		utterance.pendingChars = 0;
		utterance.dispatchedFirst = true;
		const result = this.#boundedRewrite(block, utterance.abort.signal);
		utterance.order = utterance.order.then(async () => {
			const rewritten = await result;
			if (utterance.abort.signal.aborted || !this.enforceProviderPolicy()) return;
			// Empty string: the model judged the block unspeakable (pure code).
			if (rewritten === "") return;
			// Null: rewrite failed/timed out — mechanical cleanup of the raw
			// block via the SpeakableStream keeps speech flowing.
			const spoken = rewritten ?? block;
			const segments = utterance.speakable.push(spoken.endsWith("\n") ? spoken : `${spoken}\n`);
			if (segments.length === 0) return;
			if (!utterance.handle) utterance.handle = this.#openSession(utterance.abort, utterance.record, 0);
			const speechSettings = this.#modelSource?.settings ?? settings;
			const defaultVoice = cfgSpeechVoice.get(speechSettings) || DEFAULT_TTS_VOICE;
			const blockVoice = resolveDynamicVoice(spoken, speechSettings, defaultVoice, category);
			for (const segment of segments) {
				this.#recordChunk(utterance.record, segment, blockVoice);
				utterance.handle.push(segment, blockVoice);
			}
		});
	}

	/** Run one rewrite through the bounded slot pool; never rejects. */
	async #boundedRewrite(block: string, signal: AbortSignal): Promise<string | null> {
		if (!this.#enhancer) return null;
		// Backlog cap: keep speech moving with mechanical cleanup instead of falling far behind.
		if (this.#slotWaiters.length >= MAX_REWRITE_BACKLOG) return null;
		const local = this.#enhancer.prefersLocalBackend();
		const maxSlots = local ? 1 : MAX_REWRITES_IN_FLIGHT;
		await this.#acquireSlot(maxSlots);
		try {
			if (signal.aborted || !this.#enhancer) return null;
			return await this.#enhancer.rewrite(block, signal);
		} finally {
			this.#releaseSlot();
		}
	}

	#acquireSlot(maxSlots = MAX_REWRITES_IN_FLIGHT): Promise<void> {
		const inFlight = MAX_REWRITES_IN_FLIGHT - this.#rewriteSlots;
		if (inFlight < maxSlots && this.#rewriteSlots > 0) {
			this.#rewriteSlots--;
			return Promise.resolve();
		}
		const { promise, resolve } = Promise.withResolvers<void>();
		this.#slotWaiters.push(resolve);
		return promise;
	}

	#releaseSlot(): void {
		const next = this.#slotWaiters.shift();
		if (next) next();
		else this.#rewriteSlots++;
	}

	// --- Shared synthesis/playback tail --------------------------------------

	/** Mechanical mode: feed ready segments, opening the session lazily. */
	#pushSegments(segments: string[]): void {
		if (segments.length === 0 || !this.enforceProviderPolicy()) return;
		if (!this.#handle) {
			const abort = new AbortController();
			this.#liveAborts.add(abort);
			this.#mechanicalRecord = this.#createUtteranceRecord(this.#pendingCategory);
			this.#handle = this.#openSession(abort, this.#mechanicalRecord, 0);
		}
		const record = this.#mechanicalRecord ?? this.#createUtteranceRecord(this.#pendingCategory);
		const speechSettings = this.#modelSource?.settings ?? settings;
		const defaultVoice = cfgSpeechVoice.get(speechSettings) || DEFAULT_TTS_VOICE;
		for (const segment of segments) {
			const voice = resolveDynamicVoice(segment, speechSettings, defaultVoice, this.#pendingCategory);
			this.#recordChunk(record, segment, voice);
			this.#handle.push(segment, voice);
		}
	}

	/**
	 * Open a streaming-synthesis session and chain its playback after any
	 * prior utterance's, so sequential utterances never overlap.
	 */
	#openSession(abort: AbortController, record?: SpeechUtteranceRecord, startIndex = 0): TtsStreamHandle {
		const source = this.#modelSource;
		const sessionSettings = source?.settings ?? settings;
		const voice = cfgSpeechVoice.get(sessionSettings) || DEFAULT_TTS_VOICE;
		const speed = cfgSpeechSpeed.get(sessionSettings);
		const now = Date.now();
		const chain = source
			? resolveVocalizerSpeechChain(source).filter(
					model => (this.#cloudCooldowns.get(`${model.provider}/${model.id}`) ?? 0) <= now,
				)
			: [];
		const first = chain[0];
		// A local head streams through the worker; a cloud head synthesizes per segment.
		const handle =
			source && first && first.api !== "local-inference"
				? createCloudSpeechStream({
						chain,
						resolveApiKey: model => source.registry.resolver(model, source.getSessionId?.()),
						localVoice: voice,
						localSpeed: speed,
						onPermanentFailure: model =>
							this.#cloudCooldowns.set(`${model.provider}/${model.id}`, Date.now() + CLOUD_FAILURE_COOLDOWN_MS),
						signal: abort.signal,
					})
				: ttsClient.synthesizeStream(first?.id ?? TTS_LOCAL_MODELS[0].key, { voice, speed, signal: abort.signal });
		const player = this.#createPlayer();
		player.setGain(this.#ducked ? DUCK_GAIN : 1);
		this.#liveAborts.add(abort);
		this.#livePlayers.add(player);
		this.#chain = this.#chain.then(async () => {
			try {
				await this.#play(handle, player, abort.signal, record, startIndex);
			} finally {
				this.#liveAborts.delete(abort);
				this.#livePlayers.delete(player);
			}
		});
		return handle;
	}

	/**
	 * (Re)arm the stall timer: if no delta arrives for {@link IDLE_FLUSH_MS},
	 * speak buffered text instead of holding it through a tool call or
	 * thinking block. The callback checks utterance identity itself.
	 */
	#armIdle(onIdle: () => void): void {
		this.#clearIdleTimer();
		const timer = setTimeout(() => {
			this.#idleTimer = null;
			onIdle();
		}, IDLE_FLUSH_MS);
		timer.unref?.();
		this.#idleTimer = timer;
	}

	#clearIdleTimer(): void {
		if (this.#idleTimer === null) return;
		clearTimeout(this.#idleTimer);
		this.#idleTimer = null;
	}

	/** Feed each synthesized segment into the player in arrival order; abort stops it. */
	async #play(
		handle: TtsStreamHandle,
		player: VocalizerPlayer,
		signal: AbortSignal,
		record?: SpeechUtteranceRecord,
		startIndex = 0,
	): Promise<void> {
		let started = false;
		let playbackStartMs = 0;
		let scheduledMs = 0;
		try {
			for await (const chunk of handle.chunks) {
				if (signal.aborted) break;
				if (!started) {
					player.start(chunk.sampleRate);
					playbackStartMs = Date.now();
					started = true;
				}
				const absIndex = startIndex + chunk.index;
				const durMs = chunk.sampleRate > 0 ? Math.round((chunk.pcm.length / chunk.sampleRate) * 1000) : 0;
				if (record) {
					this.#activeRecordId = record.id;
					const existing = record.chunks[absIndex];
					if (existing) existing.durationMs = durMs;
					const delayMs = Math.max(0, playbackStartMs + scheduledMs - Date.now());
					if (delayMs === 0) {
						this.#activeChunkIndex = absIndex;
					} else {
						const timer = setTimeout(() => {
							this.#chunkTimers.delete(timer);
							if (!signal.aborted && this.#activeRecordId === record.id) {
								this.#activeChunkIndex = absIndex;
							}
						}, delayMs);
						timer.unref?.();
						this.#chunkTimers.add(timer);
					}
					scheduledMs += durMs;
				}
				player.write(chunk.pcm);
			}
			if (started && !signal.aborted) {
				await player.end();
				this.#clearChunkTimers();
				if (record && this.#activeRecordId === record.id) {
					this.#activeChunkIndex = -1;
				}
				return;
			}
		} catch (error) {
			logger.debug("vocalizer: stream failed", {
				error: error instanceof Error ? error.message : String(error),
			});
		}
		this.#clearChunkTimers();
		if (record && this.#activeRecordId === record.id && !signal.aborted) {
			this.#activeChunkIndex = -1;
		}
		player.stop();
	}
}

/** Process-level vocalizer shared by the event controller and the ask tool. */
export const vocalizer = new Vocalizer();
