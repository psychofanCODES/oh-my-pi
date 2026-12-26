/**
 * Enhanced speech rewriting (`speech.enhanced`): turn assistant markdown into
 * natural spoken prose with the tiny/smol model before synthesis.
 *
 * Two pieces:
 * - {@link BlockAccumulator} — fence-aware paragraph splitter over the raw
 *   streaming deltas. Blocks are blank-line-delimited; a fenced code block
 *   never splits, and an idle-time {@link BlockAccumulator.flushPartial} while
 *   inside a fence stays silent so half a code block is never sent to the
 *   rewriter.
 * - {@link SpeechEnhancer} — the per-session rewrite service the event
 *   controller hands to the vocalizer. Resolves the tiny/smol role (same chain
 *   as the auto-thinking classifier), sends one bounded completion per block,
 *   and returns null on any failure or timeout so the caller falls back to the
 *   mechanical {@link SpeakableStream} cleanup — speech never blocks on the
 *   model.
 */
import { type AssistantMessage, completeSimple, retryTransientCompletion } from "@oh-my-pi/pi-ai";
import { logger, prompt } from "@oh-my-pi/pi-utils";
import { cfgOffline } from "../config/auxiliary-model-policy";
import type { ModelRegistry } from "../config/model-registry";
import { roleCandidatePool } from "../config/model-roles";
import { getModelMatchPreferences, resolveModelRoleValue } from "../config/model-resolver";
import type { Settings } from "../config/settings";
import speechRewritePrompt from "../prompts/system/speech-rewrite.md" with { type: "text" };
import nonCoderSpeechRewritePrompt from "../custom/speech-rewrite-noncoder.md" with { type: "text" };
import {
	clearLocalBackendFailure,
	ensureLfmRunning,
	isLocalBackendInCooldown,
	markLocalBackendFailure,
} from "../custom/lfm-daemon-client";
import { beginSpeechPriority } from "../custom/lfm-priority";
import {
	cfgCustomLfmAutoStart,
	cfgCustomLfmBackend,
	cfgCustomLfmIdleMinutes,
	cfgCustomSpeechEnableThinking,
	cfgCustomSpeechNonCoderPrompt,
	cfgCustomSpeechRollingContext,
	cfgCustomSpeechTimeoutMs,
} from "../custom/settings";
import { stripThinkForSpeech } from "../custom/strip-think";
import { journalCompletion, type ModelUsageLedger } from "../session/model-usage-journal";

const SYSTEM_PROMPT = prompt.render(speechRewritePrompt);
const NON_CODER_SYSTEM_PROMPT = prompt.render(nonCoderSpeechRewritePrompt);
// Rewrite budget: a paragraph in, a spoken paragraph (usually shorter) out.
// Always reserve enough room to survive backends that ignore `disableReasoning`
// (e.g. Qwen3 via llama.cpp catalogued `reasoning: false` but still emitting
// thinking). `maxTokens` is a hard cap — non-thinking completions still return
// in a normal spoken-paragraph budget (issue #4355).
const ANSWER_MAX_TOKENS = 1536;
/** Per-block completion deadline before falling back to mechanical cleanup. */
const REWRITE_TIMEOUT_MS = 6000;
/** Bound block characters sent to the model (huge diffs/code dumps get elided). */
const MAX_BLOCK_CHARS = 4000;
/** Bound rolling context passed to 2B speech rewriter (NVIDIA Smart-Zone hygiene). */
const MAX_ROLLING_CONTEXT_CHARS = 220;
const ROLLING_CONTEXT_TTL_MS = 5 * 60 * 1000;

function compactContextSnippet(spoken: string): string {
	const cleaned = spoken
		.replace(/\[pause(?::long)?\]/gi, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (cleaned.length <= MAX_ROLLING_CONTEXT_CHARS) return cleaned;
	const slice = cleaned.slice(-MAX_ROLLING_CONTEXT_CHARS);
	const boundary = slice.search(/[.!?]\s+/);
	return boundary >= 0 && boundary < slice.length - 20 ? slice.slice(boundary + 2).trim() : slice.trim();
}

function isLoopbackProvider(model: { api: string; provider: string; baseUrl?: string }): boolean {
	if (model.api === "local-inference" || model.provider === "local-mlx" || model.provider === "local-ollama") {
		return true;
	}
	if (!model.baseUrl) return false;
	return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(model.baseUrl);
}

/** Session-scoped dependencies; mirrors the auto-thinking classifier's deps. */
export interface SpeechEnhancerDeps {
	settings: Settings;
	registry: ModelRegistry;
	sessionId: string;
	metadataResolver?: (provider: string) => Record<string, unknown> | undefined;
	getSessionProvider?: () => string | undefined;
	/** The session being spoken; each rewrite request is journaled there as `speech-rewrite`. */
	usageLedger?: Partial<ModelUsageLedger>;
}

function extractText(content: AssistantMessage["content"]): string {
	return content
		.filter((block): block is Extract<AssistantMessage["content"][number], { type: "text" }> => block.type === "text")
		.map(block => block.text)
		.join(" ")
		.trim();
}

/**
 * Rewrites one markdown block into spoken prose via the tiny/smol role.
 * Constructed per session by the event controller and handed to the vocalizer.
 */
export class SpeechEnhancer {
	#deps: SpeechEnhancerDeps;
	#lastSpokenContext: { text: string; at: number } | null = null;

	constructor(deps: SpeechEnhancerDeps) {
		this.#deps = deps;
	}

	/** Drop any rolling spoken context (used on session reset or tests). */
	resetContext(): void {
		this.#lastSpokenContext = null;
	}

	/**
	 * Rewrite `block` for speech. Returns the spoken text (empty string when
	 * the model judged the block unspeakable — pure code/markup), or null when
	 * the rewrite failed, timed out, or no model/key resolved; the caller then
	 * falls back to mechanical normalization.
	 */
	/**
	 * Whether the currently selected speech-rewrite backend is local (used by
	 * the vocalizer to serialize concurrency to 1 and avoid piling up RAM).
	 */
	prefersLocalBackend(): boolean {
		const { settings, registry } = this.#deps;
		const backend = cfgCustomLfmBackend.get(settings);
		const targetProvider = backend === "mlx" ? "local-mlx" : "local-ollama";
		const pool = roleCandidatePool("tiny", settings, registry);
		const preferred = pool.find(candidate => candidate.provider === targetProvider);
		if (preferred) return true;
		const model = resolveModelRoleValue("@tiny", pool, {
			settings,
			matchPreferences: getModelMatchPreferences(settings),
		}).model;
		return model ? isLoopbackProvider(model) : false;
	}

	async rewrite(block: string, signal?: AbortSignal): Promise<string | null> {
		let activeLocalProvider: string | undefined;
		let releasePriority: (() => void) | undefined;
		try {
			const { settings, registry, sessionId } = this.#deps;
			// `@tiny` expands a configured `modelRoles.tiny` and otherwise falls
			// through tiny's alias to the smol priority chain — unlike bare role
			// lookup, this resolves even with no roles configured.
			const pool = roleCandidatePool("tiny", settings, registry);
			const backend = cfgCustomLfmBackend.get(settings);
			const preferredProvider = backend === "mlx" ? "local-mlx" : "local-ollama";
			const offlineAllowed = (candidate: { provider: string; api: string; baseUrl?: string }) =>
				!cfgOffline.get(settings) ||
				candidate.provider === this.#deps.getSessionProvider?.() ||
				candidate.provider === "local-mlx" ||
				candidate.provider === "local-ollama";
			const eligible = pool.filter(offlineAllowed);
			const preferredLocal = eligible.find(candidate => candidate.provider === preferredProvider);
			const model =
				preferredLocal ??
				resolveModelRoleValue("@tiny", eligible, {
					settings,
					matchPreferences: getModelMatchPreferences(settings),
				}).model;
			if (!model || !offlineAllowed(model)) return null;
			const local = isLoopbackProvider(model);
			if (local) {
				activeLocalProvider = model.provider;
				if (isLocalBackendInCooldown(model.provider)) return null;
				// Spoken replies ALWAYS preempt optional thinking paraphrases on local LFM3.
				releasePriority = beginSpeechPriority();
				if (model.provider === "local-mlx" && cfgCustomLfmAutoStart.get(settings)) {
					const ready = await ensureLfmRunning(cfgCustomLfmIdleMinutes.get(settings), signal);
					if (!ready) return null;
				}
			}
			const apiKey = await registry.getApiKey(model, sessionId);
			if (!apiKey) return null;
			// Resolve metadata after getApiKey so the session-sticky credential is recorded first.
			const metadata = this.#deps.metadataResolver?.(model.provider);
			const bounded = boundBlock(block);
			const useRollingContext = cfgCustomSpeechRollingContext.get(settings);
			const freshContext =
				useRollingContext &&
				this.#lastSpokenContext !== null &&
				Date.now() - this.#lastSpokenContext.at <= ROLLING_CONTEXT_TTL_MS
					? this.#lastSpokenContext.text
					: "";
			const userMessage = freshContext
				? `<recent_context>\n${freshContext}\n</recent_context>\n\n<current_reply>\n${bounded}\n</current_reply>`
				: bounded;
			const journal = journalCompletion(this.#deps.usageLedger, { purpose: "speech-rewrite", role: "tiny" });
			const systemPrompt = cfgCustomSpeechNonCoderPrompt.get(settings) ? NON_CODER_SYSTEM_PROMPT : SYSTEM_PROMPT;
			const enableThinking = local && cfgCustomSpeechEnableThinking.get(settings);
			const timeoutMs = local ? Math.max(REWRITE_TIMEOUT_MS, cfgCustomSpeechTimeoutMs.get(settings)) : REWRITE_TIMEOUT_MS;
			const maxTokens = enableThinking ? Math.max(ANSWER_MAX_TOKENS, 1024) : ANSWER_MAX_TOKENS;
			const response = await retryTransientCompletion(
				async () => {
					if (!offlineAllowed(model)) {
						throw new Error("Speech rewrite provider no longer matches the active session provider.");
					}
					const timeout = AbortSignal.timeout(timeoutMs);
					const attempt = await completeSimple(
						model,
						{
							systemPrompt: [systemPrompt],
							messages: [{ role: "user", content: userMessage, timestamp: Date.now() }],
						},
						{
							apiKey: registry.resolver(model, sessionId),
							sessionId,
							maxTokens,
							disableReasoning: !enableThinking,
							metadata,
							signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
							oneOff: true,
						},
					);
					// Reported per attempt: a transient retry was billed too and would otherwise be replaced.
					// An on-device model bills nothing and its failure may never have reached the worker,
					// so only a rewrite it produced is journaled.
					if (model.api !== "local-inference" || attempt.stopReason === "stop") journal?.(attempt, bounded);
					return attempt;
				},
				{ signal, provider: model.provider, ...(local ? { maxAttempts: 1 } : {}) },
			);
			if (response.stopReason !== "stop") {
				if (local && !signal?.aborted) markLocalBackendFailure(model.provider);
				logger.debug("speech-enhancer: rewrite stopped unexpectedly", {
					stopReason: response.stopReason,
					error: response.errorMessage,
				});
				return null;
			}
			if (local) clearLocalBackendFailure(model.provider);
			const rawText = extractText(response.content);
			// Local small models may emit <think> even with disableReasoning; return null (mechanical fallback), never "".
			const cleaned = local ? stripThinkForSpeech(rawText) : rawText;
			if (cleaned && cleaned.trim().length > 0) {
				const snippet = compactContextSnippet(cleaned);
				if (snippet) this.#lastSpokenContext = { text: snippet, at: Date.now() };
			}
			return cleaned;
		} catch (error) {
			if (!signal?.aborted) {
				if (activeLocalProvider) markLocalBackendFailure(activeLocalProvider);
				logger.debug("speech-enhancer: rewrite failed", {
					error: error instanceof Error ? error.message : String(error),
				});
			}
			return null;
		} finally {
			releasePriority?.();
		}
	}
}

/** Elide the middle of an oversized block so the prompt stays bounded. */
function boundBlock(block: string): string {
	if (block.length <= MAX_BLOCK_CHARS) return block;
	const half = MAX_BLOCK_CHARS / 2;
	return `${block.slice(0, half)}\n… (elided) …\n${block.slice(-half)}`;
}

/**
 * Fence-aware paragraph accumulator over raw streaming deltas. One instance
 * per utterance.
 */
export class BlockAccumulator {
	/** Complete lines of the block being accumulated. */
	#lines: string[] = [];
	/** Trailing characters of the current, still-incomplete line. */
	#partial = "";
	/** Opening fence chars while inside a code block, else null. */
	#fence: string | null = null;
	/** Index into {@link #lines} where the open fence started (drop point for a truncated fence). */
	#fenceStart = 0;

	/** Feed a delta; returns the blocks it completed, in order. */
	push(delta: string): string[] {
		const out: string[] = [];
		let text = this.#partial + delta;
		for (;;) {
			const nl = text.indexOf("\n");
			if (nl === -1) break;
			const line = text.slice(0, nl);
			text = text.slice(nl + 1);
			this.#consumeLine(line, out);
		}
		this.#partial = text;
		return out;
	}

	/**
	 * Message end: drain everything. An unterminated code fence is dropped from
	 * its opening line onward (a truncated block is never worth speaking); the
	 * prose before it still comes out.
	 */
	flush(): string | null {
		if (this.#partial.length > 0) {
			this.#lines.push(this.#partial);
			this.#partial = "";
		}
		if (this.#fence !== null) {
			this.#lines.length = this.#fenceStart;
			this.#fence = null;
		}
		return this.#take();
	}

	/**
	 * Generation stalled: drain the pending partial block — unless we are
	 * inside a code fence, where the only thing buffered is code and speaking
	 * or rewriting half a fence would re-introduce vocalized code. Fence state
	 * is preserved so the eventual closing fence still matches.
	 */
	flushPartial(): string | null {
		if (this.#fence !== null) return null;
		if (this.#partial.length > 0) {
			this.#lines.push(this.#partial);
			this.#partial = "";
		}
		return this.#take();
	}

	#consumeLine(line: string, out: string[]): void {
		const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (this.#fence === null && fence !== undefined) {
			this.#fence = fence.slice(0, 3);
			this.#fenceStart = this.#lines.length;
		} else if (this.#fence !== null && fence?.startsWith(this.#fence)) {
			this.#fence = null;
		}
		if (this.#fence === null && fence === undefined && line.trim().length === 0) {
			const block = this.#take();
			if (block !== null) out.push(block);
			return;
		}
		this.#lines.push(line);
	}

	#take(): string | null {
		if (this.#lines.length === 0) return null;
		const block = this.#lines.join("\n");
		this.#lines = [];
		return block;
	}
}
