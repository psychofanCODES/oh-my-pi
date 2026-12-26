/**
 * Real silence-based manual pauses for local Phonon TTS.
 *
 * Supported tags (case-insensitive):
 *   - `[pause]`           -> 450 ms
 *   - `[pause:short]`     -> 300 ms
 *   - `[pause:medium]`    -> 450 ms
 *   - `[pause:long]`      -> 750 ms
 *   - `[pause:<N>ms]`     -> clamped to 100..2000 ms
 *   - `[pause:<N>s]`      -> clamped to 100..2000 ms
 *
 * Malformed `[pause...]` tags are stripped silently so Phonon never reads
 * the word "pause" aloud.
 */

export const DEFAULT_PAUSE_MS = 450;
export const SHORT_PAUSE_MS = 300;
export const MEDIUM_PAUSE_MS = 450;
export const LONG_PAUSE_MS = 750;
export const MIN_PAUSE_MS = 100;
export const MAX_PAUSE_MS = 2000;

const PAUSE_TAG_RE = /\[pause(?::([^\]]*))?\]/gi;

export type PausePart = { kind: "text"; text: string } | { kind: "pause"; ms: number };

function clampPauseMs(ms: number): number {
	return Math.max(MIN_PAUSE_MS, Math.min(MAX_PAUSE_MS, Math.round(ms)));
}

function parsePauseDuration(rawSpec: string | undefined): number | null {
	if (rawSpec === undefined) return DEFAULT_PAUSE_MS;
	const spec = rawSpec.trim().toLowerCase();
	if (spec === "") return DEFAULT_PAUSE_MS;
	if (spec === "short") return SHORT_PAUSE_MS;
	if (spec === "medium") return MEDIUM_PAUSE_MS;
	if (spec === "long") return LONG_PAUSE_MS;
	const msMatch = /^(\d+(?:\.\d+)?)\s*ms$/.exec(spec);
	if (msMatch) return clampPauseMs(Number(msMatch[1]));
	const secMatch = /^(\d+(?:\.\d+)?)\s*s$/.exec(spec);
	if (secMatch) return clampPauseMs(Number(secMatch[1]) * 1000);
	return null;
}

export function hasPauseTag(text: string): boolean {
	return /\[pause(?::[^\]]*)?\]/i.test(text);
}

export function stripPauseTags(text: string): string {
	return text
		.replace(PAUSE_TAG_RE, " ")
		.replace(/\s+([,.;:!?])/g, "$1")
		.replace(/\s+/g, " ")
		.trim();
}

export function parsePauseParts(text: string): PausePart[] {
	const raw: PausePart[] = [];
	let lastIndex = 0;
	let pendingText = "";

	const flushText = () => {
		const cleaned = pendingText
			.replace(/\s+([,.;:!?])/g, "$1")
			.replace(/\s+/g, " ")
			.trim();
		pendingText = "";
		if (cleaned) raw.push({ kind: "text", text: cleaned });
	};

	const pushPause = (ms: number) => {
		flushText();
		const prev = raw[raw.length - 1];
		if (prev?.kind === "pause") {
			raw[raw.length - 1] = { kind: "pause", ms: clampPauseMs(prev.ms + ms) };
		} else {
			raw.push({ kind: "pause", ms });
		}
	};

	PAUSE_TAG_RE.lastIndex = 0;
	let match: RegExpExecArray | null;
	while ((match = PAUSE_TAG_RE.exec(text)) !== null) {
		pendingText += text.slice(lastIndex, match.index);
		lastIndex = match.index + match[0].length;
		const ms = parsePauseDuration(match[1]);
		if (ms !== null) {
			pushPause(ms);
		} else {
			pendingText += " ";
		}
	}
	pendingText += text.slice(lastIndex);
	flushText();

	// Drop leading and trailing pauses so audio starts and ends cleanly.
	while (raw.length > 0 && raw[0]!.kind === "pause") raw.shift();
	while (raw.length > 0 && raw[raw.length - 1]!.kind === "pause") raw.pop();

	return raw;
}

export function makeSilencePcm(sampleRate: number, ms: number): Float32Array {
	const samples = Math.max(0, Math.round((sampleRate * ms) / 1000));
	return new Float32Array(samples);
}

export function concatPcm(chunks: readonly Float32Array[]): Float32Array {
	let total = 0;
	for (const chunk of chunks) total += chunk.length;
	const out = new Float32Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		if (chunk.length === 0) continue;
		out.set(chunk, offset);
		offset += chunk.length;
	}
	return out;
}
