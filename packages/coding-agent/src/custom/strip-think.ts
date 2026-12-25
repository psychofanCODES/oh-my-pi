/**
 * Hardened `<think>` tag sanitizer for local small-model speech rewriting.
 *
 * Handles three cases that upstream `openai-completions.ts` leaves unstripped
 * for custom `models.yml` providers:
 * 1. Paired `<think>...</think>` blocks (case-insensitive, multiline).
 * 2. Orphan `</think>` (implied-open chat template): drops everything through
 *    the last closing tag.
 * 3. Unclosed `<think>` (truncated generation): drops from the opening tag to
 *    EOF.
 *
 * Returns `null` when nothing speakable remains so the vocalizer falls back
 * cleanly to mechanical cleanup — never `""` (total silence).
 */
export function stripThinkForSpeech(raw: string): string | null {
	let text = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "");

	const orphanCloseMatch = /<\/think>/gi;
	let lastCloseEnd = -1;
	for (;;) {
		const match = orphanCloseMatch.exec(text);
		if (!match) break;
		lastCloseEnd = match.index + match[0].length;
	}
	if (lastCloseEnd !== -1) {
		text = text.slice(lastCloseEnd);
	}

	const unclosedOpenMatch = /<think\b[^>]*>/i.exec(text);
	if (unclosedOpenMatch) {
		text = text.slice(0, unclosedOpenMatch.index);
	}

	const cleaned = text.trim();
	return cleaned.length > 0 ? cleaned : null;
}
