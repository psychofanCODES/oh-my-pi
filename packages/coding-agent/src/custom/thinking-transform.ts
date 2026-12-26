/**
 * On-demand, cached LFM3 thinking transformer powering the nearby
 * `[Original] [Summary] [Paraphrase]` controls on thinking blocks.
 *
 * Uses the already-installed local MLX model (`LiquidAI/LFM3-VL-2B-MLX-4bit` on
 * `127.0.0.1:18113`). Caches only successful (`"ready"`) outputs in a bounded
 * in-memory LRU map, deduplicates inflight requests, and always falls back
 * cleanly to `"original"` if LFM3 is offline, slow, or returns empty output.
 */
import { settings } from "../config/settings";
import { DEFAULT_LFM_MLX_HOST, DEFAULT_LFM_MLX_MODEL, DEFAULT_LFM_MLX_PORT } from "./lfm-daemon-module";
import { ensureLfmRunning } from "./lfm-daemon-client";
import {
	beginThinkingTransform,
	isSpeechPriorityActive,
	onSpeechPriorityStart,
} from "./lfm-priority";
import {
	cfgCustomLfmAutoStart,
	cfgCustomLfmBackend,
	cfgCustomLfmIdleMinutes,
	cfgCustomThinkingTransformEnabled,
	safeGetCustom,
} from "./settings";
import { stripThinkForSpeech } from "./strip-think";

export type ThinkingViewMode = "original" | "summary" | "paraphrase";

export interface ThinkingTransformResult {
	readonly mode: "summary" | "paraphrase";
	readonly status: "ready" | "fallback";
	readonly text?: string;
	readonly note?: string;
}

export interface ThinkingTransformDeps {
	readonly host?: string;
	readonly port?: number;
	readonly model?: string;
	readonly timeoutMs?: number;
	readonly fetchImpl?: typeof fetch;
	readonly ensureReady?: (idleMinutes: number) => Promise<boolean>;
}

const MAX_CACHE_ENTRIES = 128;
const DEFAULT_TIMEOUT_MS = 20_000;
const FALLBACK_NOTE = "LFM3 unavailable — showing Original";

const SUMMARY_SYSTEM_PROMPT =
	"Summarize the following AI thinking trace in 2 or 3 short, plain-English sentences for a non-coder. Preserve key decisions, caveats, and negations (never drop words like 'not' or 'no'). No bullet points, no markdown, no jargon.";

const PARAPHRASE_SYSTEM_PROMPT =
	"Paraphrase the following AI thinking trace into clear, plain everyday English for a non-coder, keeping the reasoning order, key facts, caveats, and negations (never drop words like 'not' or 'no'). Avoid jargon and markdown.";

const readyCache = new Map<string, ThinkingTransformResult>();
const inflightRequests = new Map<string, Promise<ThinkingTransformResult>>();

function fnv1aHex(input: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

function cacheKey(text: string, mode: "summary" | "paraphrase"): string {
	return `${mode}:${text.length}:${fnv1aHex(text)}`;
}

function readLru(key: string): ThinkingTransformResult | undefined {
	const hit = readyCache.get(key);
	if (!hit) return undefined;
	// Refresh insertion order for simple LRU eviction.
	readyCache.delete(key);
	readyCache.set(key, hit);
	return hit;
}

function writeLru(key: string, value: ThinkingTransformResult): void {
	if (readyCache.has(key)) readyCache.delete(key);
	readyCache.set(key, value);
	while (readyCache.size > MAX_CACHE_ENTRIES) {
		const oldest = readyCache.keys().next().value;
		if (oldest === undefined) break;
		readyCache.delete(oldest);
	}
}

export function clearThinkingTransformCache(): void {
	readyCache.clear();
	inflightRequests.clear();
}

export function getCachedThinkingTransform(
	text: string,
	mode: "summary" | "paraphrase",
): ThinkingTransformResult | undefined {
	const trimmed = text.trim();
	if (!trimmed) return undefined;
	return readLru(cacheKey(trimmed, mode));
}

function resolvePort(override?: number): number {
	if (override && Number.isInteger(override) && override > 0 && override < 65536) return override;
	const raw = Number(process.env.OMP_LFM_MLX_PORT);
	return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : DEFAULT_LFM_MLX_PORT;
}

export async function requestThinkingTransform(
	text: string,
	mode: "summary" | "paraphrase",
	deps?: ThinkingTransformDeps,
): Promise<ThinkingTransformResult> {
	const trimmed = text.trim();
	if (!trimmed) {
		return { mode, status: "fallback", note: "No thinking text to transform — showing Original" };
	}
	const enabled = safeGetCustom(() => cfgCustomThinkingTransformEnabled.get(settings), true);
	if (!enabled) {
		return { mode, status: "fallback", note: "Thinking paraphrase is turned off — showing Original" };
	}
	if (isSpeechPriorityActive()) {
		return { mode, status: "fallback", note: "Spoken reply has priority — click pill to retry" };
	}
	const key = cacheKey(trimmed, mode);
	const cached = readLru(key);
	if (cached) return cached;

	const existing = inflightRequests.get(key);
	if (existing) return existing;

	const work = (async (): Promise<ThinkingTransformResult> => {
		const fetchImpl = deps?.fetchImpl ?? fetch;
		const host = deps?.host ?? DEFAULT_LFM_MLX_HOST;
		const port = resolvePort(deps?.port);
		const model = deps?.model ?? (process.env.OMP_LFM_MLX_MODEL?.trim() || DEFAULT_LFM_MLX_MODEL);
		const timeoutMs = deps?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

		const autoStart = safeGetCustom(() => cfgCustomLfmAutoStart.get(settings), true);
		const backend = safeGetCustom(() => cfgCustomLfmBackend.get(settings), "mlx");
		const idleMinutes = safeGetCustom(() => cfgCustomLfmIdleMinutes.get(settings), 15);
		const ensureReady = deps?.ensureReady ?? (autoStart && backend === "mlx" ? ensureLfmRunning : undefined);

		const endpoint = `http://${host}:${port}/v1/chat/completions`;
		const body = JSON.stringify({
			model,
			messages: [
				{
					role: "system",
					content: mode === "summary" ? SUMMARY_SYSTEM_PROMPT : PARAPHRASE_SYSTEM_PROMPT,
				},
				{ role: "user", content: trimmed },
			],
			max_tokens: mode === "summary" ? 180 : 420,
			temperature: mode === "summary" ? 0.15 : 0.2,
			stream: false,
			enable_thinking: false,
		});

		const yieldController = new AbortController();
		let yieldedToSpeech = false;
		const unsubscribe = onSpeechPriorityStart(() => {
			yieldedToSpeech = true;
			yieldController.abort();
		});
		const endTransform = beginThinkingTransform();

		const invoke = async (): Promise<ThinkingTransformResult | null> => {
			if (yieldedToSpeech || isSpeechPriorityActive()) {
				yieldedToSpeech = true;
				return null;
			}
			const signal = AbortSignal.any([yieldController.signal, AbortSignal.timeout(timeoutMs)]);
			const res = await fetchImpl(endpoint, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body,
				signal,
			});
			if (!res.ok) return null;
			const data = (await res.json()) as {
				choices?: Array<{ message?: { content?: string } }>;
			};
			const rawContent = data.choices?.[0]?.message?.content ?? "";
			const cleaned = stripThinkForSpeech(rawContent)?.trim();
			if (!cleaned) return null;
			return { mode, status: "ready", text: cleaned };
		};

		try {
			let result = await invoke();
			if (!result && !yieldedToSpeech && ensureReady) {
				const woke = await ensureReady(idleMinutes).catch(() => false);
				if (woke && !yieldedToSpeech) result = await invoke();
			}
			if (yieldedToSpeech || isSpeechPriorityActive()) {
				return { mode, status: "fallback", note: "Yielded to spoken reply — click pill to retry" };
			}
			if (!result) {
				return { mode, status: "fallback", note: FALLBACK_NOTE };
			}
			writeLru(key, result);
			return result;
		} catch {
			if (yieldedToSpeech || yieldController.signal.aborted || isSpeechPriorityActive()) {
				return { mode, status: "fallback", note: "Yielded to spoken reply — click pill to retry" };
			}
			if (ensureReady) {
				try {
					const woke = await ensureReady(idleMinutes).catch(() => false);
					if (woke && !yieldedToSpeech) {
						const retry = await invoke();
						if (retry) {
							writeLru(key, retry);
							return retry;
						}
					}
				} catch {
					// Fall through to Original fallback.
				}
			}
			return {
				mode,
				status: "fallback",
				note: yieldedToSpeech ? "Yielded to spoken reply — click pill to retry" : FALLBACK_NOTE,
			};
		} finally {
			unsubscribe();
			endTransform();
		}
	})();

	inflightRequests.set(key, work);
	try {
		return await work;
	} finally {
		inflightRequests.delete(key);
	}
}
