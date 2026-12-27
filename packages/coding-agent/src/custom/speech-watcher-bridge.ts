/**
 * Authenticated loopback HTTP bridge exposing live speech controls, sentence-synced
 * transcripts, and LFM3 daemon wake/stop triggers to the native macOS menu-bar watcher.
 *
 * Security: binds strictly to `127.0.0.1:0` and requires `X-OMP-Token` for every
 * mutating POST endpoint. Pointer metadata is written atomically with mode `0600`
 * inside a `0700` directory at `~/.omp/run/speech-watcher/active.json`.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { settings as globalSettings, type Settings } from "../config/settings";
import type { Vocalizer } from "../tts/vocalizer";
import { buildVoiceRuntimeOptions, isSafeVoiceStem } from "./custom-voices";
import { ensureLfmRunning, stopLfmDaemon } from "./lfm-daemon-client";
import { isThinkingTransformActive } from "./lfm-priority";
import {
	cfgCustomSpeechDynamicVoices,
	cfgCustomSpeechVoice,
	cfgCustomSpeechVoiceAlert,
	cfgCustomSpeechVoiceExplain,
	cfgCustomSpeechVoiceMode,
	cfgCustomSpeechVoiceNotify,
	cfgCustomThinkingTransformEnabled,
	safeGetCustom,
} from "./settings";
import type { SpeechCategory } from "./voice-router";

export interface SpeechWatcherBridgeHandle {
	readonly port: number;
	readonly token: string;
	readonly pointerPath: string;
	stop(): void;
}

export interface SpeechWatcherBridgeOptions {
	vocalizer: Pick<
		Vocalizer,
		"getWatcherSnapshot" | "clear" | "rewind" | "replay" | "setMuted" | "setSpeed"
	> & {
		previewVoice?: Vocalizer["previewVoice"];
		setPaused?: Vocalizer["setPaused"];
		seekSeconds?: Vocalizer["seekSeconds"];
	};
	settings?: Settings;
	cwd: () => string;
	getSessionId: () => string | undefined;
	pointerPath?: string;
	idleMinutes?: () => number;
	wakeLfm?: (idleMinutes: number) => Promise<boolean>;
	stopLfm?: () => Promise<unknown>;
}

export function defaultSpeechWatcherPointerPath(): string {
	return path.join(os.homedir(), ".omp", "run", "speech-watcher", "active.json");
}

function writePointerFile(pointerPath: string, payload: Record<string, unknown>): void {
	const dir = path.dirname(pointerPath);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const tmpPath = `${pointerPath}.tmp.${process.pid}.${Date.now()}`;
	fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
	fs.renameSync(tmpPath, pointerPath);
	try {
		fs.chmodSync(pointerPath, 0o600);
	} catch {
		// Ignore on filesystems that don't support chmod.
	}
}

function removeOwnedPointerFile(pointerPath: string, ownerPid: number): void {
	try {
		const raw = fs.readFileSync(pointerPath, "utf8");
		const parsed = JSON.parse(raw) as { pid?: number };
		if (parsed.pid === ownerPid) {
			fs.unlinkSync(pointerPath);
		}
	} catch {
		// Already removed or unreadable.
	}
}

function tokensEqual(expected: string, actual: string | null): boolean {
	if (!actual) return false;
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(actual, "utf8");
	if (a.length !== b.length) return false;
	return crypto.timingSafeEqual(a, b);
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
	try {
		const text = await req.text();
		if (!text.trim()) return {};
		const parsed = JSON.parse(text);
		return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}

export function startSpeechWatcherBridge(options: SpeechWatcherBridgeOptions): SpeechWatcherBridgeHandle {
	const token = crypto.randomBytes(24).toString("hex");
	const pointerPath = options.pointerPath ?? defaultSpeechWatcherPointerPath();
	const startedAt = Date.now();
	const wakeLfm = options.wakeLfm ?? ((mins: number) => ensureLfmRunning(mins));
	const stopLfm = options.stopLfm ?? (() => stopLfmDaemon());
	const activeSettings = options.settings ?? globalSettings;

	const voiceConfigSnapshot = () => {
		const voiceMode = safeGetCustom(() => cfgCustomSpeechVoiceMode.get(activeSettings), "single");
		const voiceSingle = safeGetCustom(() => cfgCustomSpeechVoice.get(activeSettings), "");
		const voiceNotify = safeGetCustom(() => cfgCustomSpeechVoiceNotify.get(activeSettings), "delia");
		const voiceExplain = safeGetCustom(() => cfgCustomSpeechVoiceExplain.get(activeSettings), "easton");
		const voiceAlert = safeGetCustom(() => cfgCustomSpeechVoiceAlert.get(activeSettings), "easton");
		const thinkingTransformEnabled = safeGetCustom(
			() => cfgCustomThinkingTransformEnabled.get(activeSettings),
			true,
		);
		const availableVoices = safeGetCustom(
			() => buildVoiceRuntimeOptions(false).map(o => ({ id: o.value, label: o.label })),
			[],
		);
		return {
			thinkingTransforming: isThinkingTransformActive(),
			thinkingTransformEnabled,
			voiceMode,
			voiceSingle,
			voiceNotify,
			voiceExplain,
			voiceAlert,
			availableVoices,
		};
	};

	const snapshotPayload = (port: number, extra?: Record<string, unknown>): Record<string, unknown> => ({
		pid: process.pid,
		port,
		cwd: options.cwd(),
		sessionId: options.getSessionId() ?? null,
		updatedAt: Date.now(),
		...options.vocalizer.getWatcherSnapshot(),
		...voiceConfigSnapshot(),
		...(extra ?? {}),
	});

	let serverPort = 0;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req): Promise<Response> {
			const url = new URL(req.url);
			const port = serverPort;
			if (req.method === "GET" && url.pathname === "/state") {
				return jsonResponse(snapshotPayload(port));
			}
			if (req.method !== "POST") {
				return jsonResponse({ error: "not_found" }, 404);
			}
			if (!tokensEqual(token, req.headers.get("x-omp-token"))) {
				return jsonResponse({ error: "unauthorized" }, 401);
			}
			const body = await readJsonBody(req);
			if (url.pathname === "/stop") {
				options.vocalizer.clear();
				return jsonResponse(snapshotPayload(port, { ok: true }));
			}
			if (url.pathname === "/rewind") {
				const steps = typeof body.steps === "number" && Number.isFinite(body.steps) ? body.steps : 1;
				const ok = options.vocalizer.rewind(steps);
				return jsonResponse(snapshotPayload(port, { ok }));
			}
			if (url.pathname === "/replay") {
				const utteranceId =
					typeof body.utteranceId === "number" && Number.isFinite(body.utteranceId)
						? Math.floor(body.utteranceId)
						: undefined;
				const fromIndex =
					typeof body.fromIndex === "number" && Number.isFinite(body.fromIndex)
						? Math.floor(body.fromIndex)
						: undefined;
				const ok = options.vocalizer.replay({ utteranceId, fromIndex });
				return jsonResponse(snapshotPayload(port, { ok }));
			}
			if (url.pathname === "/mute") {
				const current = options.vocalizer.getWatcherSnapshot().muted;
				const target = typeof body.muted === "boolean" ? body.muted : !current;
				const muted = options.vocalizer.setMuted(target);
				return jsonResponse(snapshotPayload(port, { ok: true, muted }));
			}
			if (url.pathname === "/pause") {
				const current = options.vocalizer.getWatcherSnapshot().paused;
				const target = typeof body.paused === "boolean" ? body.paused : !current;
				const paused = options.vocalizer.setPaused ? options.vocalizer.setPaused(target) : current;
				return jsonResponse(snapshotPayload(port, { ok: Boolean(options.vocalizer.setPaused), paused }));
			}
			if (url.pathname === "/seek") {
				const raw = typeof body.deltaSeconds === "number" && Number.isFinite(body.deltaSeconds) ? body.deltaSeconds : -15;
				const ok = options.vocalizer.seekSeconds ? options.vocalizer.seekSeconds(raw) : false;
				return jsonResponse(snapshotPayload(port, { ok }));
			}
			if (url.pathname === "/speed") {
				const raw = typeof body.speed === "number" && Number.isFinite(body.speed) ? body.speed : 1.0;
				const speed = options.vocalizer.setSpeed(raw);
				return jsonResponse(snapshotPayload(port, { ok: true, speed }));
			}
			if (url.pathname === "/lfm/wake") {
				const mins = options.idleMinutes?.() ?? 15;
				const ok = await wakeLfm(mins).catch(() => false);
				return jsonResponse(snapshotPayload(port, { ok }));
			}
			if (url.pathname === "/lfm/stop") {
				await stopLfm().catch(() => {});
				return jsonResponse(snapshotPayload(port, { ok: true }));
			}
			if (url.pathname === "/voice-config") {
				let changed = false;
				if (body.voiceMode === "single" || body.voiceMode === "dual") {
					cfgCustomSpeechVoiceMode.set(activeSettings, body.voiceMode);
					cfgCustomSpeechDynamicVoices.set(activeSettings, body.voiceMode === "dual");
					changed = true;
				}
				const setSafeVoice = (raw: unknown, setter: (v: string) => void) => {
					if (typeof raw !== "string") return;
					const trimmed = raw.trim();
					if (trimmed === "" || isSafeVoiceStem(trimmed)) {
						setter(trimmed);
						changed = true;
					}
				};
				setSafeVoice(body.voiceSingle, v => cfgCustomSpeechVoice.set(activeSettings, v));
				setSafeVoice(body.voiceNotify, v => cfgCustomSpeechVoiceNotify.set(activeSettings, v));
				setSafeVoice(body.voiceExplain, v => cfgCustomSpeechVoiceExplain.set(activeSettings, v));
				setSafeVoice(body.voiceAlert, v => cfgCustomSpeechVoiceAlert.set(activeSettings, v));
				if (typeof body.thinkingTransformEnabled === "boolean") {
					cfgCustomThinkingTransformEnabled.set(activeSettings, body.thinkingTransformEnabled);
					changed = true;
				}
				return jsonResponse(snapshotPayload(port, { ok: changed }));
			}
			if (url.pathname === "/voice-preview") {
				const voice = typeof body.voice === "string" ? body.voice.trim() : "";
				const role: SpeechCategory | undefined =
					body.role === "notify" || body.role === "explain" || body.role === "alert" ? body.role : undefined;
				const ok = Boolean(voice && options.vocalizer.previewVoice?.(voice, role));
				return jsonResponse(snapshotPayload(port, { ok }));
			}
			return jsonResponse({ error: "not_found" }, 404);
		},
	});

	const port = server.port ?? 0;
	serverPort = port;
	writePointerFile(pointerPath, {
		pid: process.pid,
		port,
		token,
		cwd: options.cwd(),
		sessionId: options.getSessionId() ?? null,
		startedAt,
	});

	let stopped = false;
	return {
		port,
		token,
		pointerPath,
		stop(): void {
			if (stopped) return;
			stopped = true;
			server.stop(true);
			removeOwnedPointerFile(pointerPath, process.pid);
		},
	};
}