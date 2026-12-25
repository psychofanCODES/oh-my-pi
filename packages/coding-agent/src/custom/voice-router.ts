/**
 * Deterministic 0 ms voice router for dynamic male/female Phonon voices.
 *
 * Categories:
 * - `alert`  -> errors, warnings, failures (default male: `easton`, or custom override)
 * - `notify` -> short confirmations/notifications/status pings (default female: `delia`)
 * - `explain` -> longer explanations, tables, walkthroughs (default male: `easton`, or custom override)
 */
import type { Settings } from "../config/settings";
import {
	cfgCustomSpeechDynamicVoices,
	cfgCustomSpeechVoice,
	cfgCustomSpeechVoiceAlert,
	cfgCustomSpeechVoiceExplain,
	cfgCustomSpeechVoiceNotify,
} from "./settings";

export type SpeechCategory = "notify" | "explain" | "alert";

const ALERT_RE = /\b(error|failed|failure|warning|caution|blocked|exception|crash|denied|timeout|timed out)\b/i;
const SHORT_NOTIFY_MAX_CHARS = 160;

export function classifySpeechCategory(text: string, explicit?: SpeechCategory): SpeechCategory {
	if (explicit) return explicit;
	const trimmed = text.trim();
	if (ALERT_RE.test(trimmed)) return "alert";
	if (trimmed.length <= SHORT_NOTIFY_MAX_CHARS && !trimmed.includes("\n") && !trimmed.includes("```")) {
		return "notify";
	}
	return "explain";
}

export function resolveDynamicVoice(
	text: string,
	settings: Settings,
	defaultVoice: string,
	explicitCategory?: SpeechCategory,
): string {
	// Explicit "Custom Voice Override" (e.g. "jarvis") always takes priority when set.
	const override = cfgCustomSpeechVoice.get(settings).trim();
	if (override) return override;
	if (!cfgCustomSpeechDynamicVoices.get(settings)) {
		return defaultVoice;
	}
	const category = classifySpeechCategory(text, explicitCategory);
	if (category === "alert") {
		return cfgCustomSpeechVoiceAlert.get(settings).trim() || defaultVoice;
	}
	if (category === "notify") {
		return cfgCustomSpeechVoiceNotify.get(settings).trim() || defaultVoice;
	}
	return cfgCustomSpeechVoiceExplain.get(settings).trim() || defaultVoice;
}
