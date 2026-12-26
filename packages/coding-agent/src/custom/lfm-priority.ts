/**
 * Lightweight in-process arbiter ensuring spoken reply rewriting ALWAYS takes
 * priority over optional local LFM3 thinking summaries/paraphrases.
 *
 * Also tracks active thinking-transform work so the macOS menu-bar watcher can
 * distinguish LFM3 paraphrasing (periwinkle blue) from active speech (sky blue).
 */

let activeSpeechCount = 0;
let activeThinkingTransformCount = 0;
const speechStartListeners = new Set<() => void>();

export function beginSpeechPriority(): () => void {
	activeSpeechCount += 1;
	if (activeSpeechCount === 1) {
		for (const listener of [...speechStartListeners]) {
			try {
				listener();
			} catch {
				// Listener failures must never block spoken replies.
			}
		}
	}
	let released = false;
	return () => {
		if (released) return;
		released = true;
		if (activeSpeechCount > 0) activeSpeechCount -= 1;
	};
}

export function isSpeechPriorityActive(): boolean {
	return activeSpeechCount > 0;
}

export function onSpeechPriorityStart(listener: () => void): () => void {
	speechStartListeners.add(listener);
	return () => {
		speechStartListeners.delete(listener);
	};
}

export function beginThinkingTransform(): () => void {
	activeThinkingTransformCount += 1;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		if (activeThinkingTransformCount > 0) activeThinkingTransformCount -= 1;
	};
}

export function isThinkingTransformActive(): boolean {
	return activeThinkingTransformCount > 0;
}

export function resetLfmPriorityForTest(): void {
	activeSpeechCount = 0;
	activeThinkingTransformCount = 0;
	speechStartListeners.clear();
}
