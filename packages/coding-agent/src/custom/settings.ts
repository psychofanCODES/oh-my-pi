/**
 * Custom settings declared under the `Custom` tab in `/settings`.
 *
 * Every numeric setting provides static `ui.options` presets because
 * `config/settings-defs.ts` hides numeric settings without them.
 */
import { register } from "../config/registry";

/**
 * Safely read a custom setting when callers (tests, benches, SDK embedders)
 * invoke UI painters or mention sources before `Settings.init()` has run.
 */
export function safeGetCustom<T>(reader: () => T, fallback: T): T {
	try {
		return reader();
	} catch {
		return fallback;
	}
}

export const cfgCustomLfmBackend = register({
	id: "custom.lfm.backend",
	type: "enum",
	values: ["mlx", "ollama"] as const,
	default: "mlx",
	ui: {
		tab: "custom",
		group: "Local AI Daemon",
		label: "Local LFM3 Backend",
		description:
			"Fast MLX server managed by OMP daemon (51-58 tok/s warm) or Ollama Desktop (lfm3-vl / lfm3-vl-unc).",
		options: [
			{ value: "mlx", label: "MLX Server (Fast, OMP-managed)" },
			{ value: "ollama", label: "Ollama Desktop (127.0.0.1:11434)" },
		],
	},
});

export const cfgCustomLfmAutoStart = register({
	id: "custom.lfm.autoStart",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Local AI Daemon",
		label: "Auto-Start MLX Server",
		description:
			"Start and warm up the managed mlx_vlm.server automatically when OMP opens (and when local speech rewriting or @a:tiny needs it).",
	},
});

export const cfgCustomLfmIdleMinutes = register({
	id: "custom.lfm.idleMinutes",
	type: "number",
	default: 15,
	ui: {
		tab: "custom",
		group: "Local AI Daemon",
		label: "MLX Idle Unload (minutes)",
		description: "Stop the managed mlx_vlm.server after being idle this long to free Mac RAM.",
		options: [
			{ value: "5", label: "5 minutes" },
			{ value: "10", label: "10 minutes" },
			{ value: "15", label: "15 minutes" },
			{ value: "30", label: "30 minutes" },
			{ value: "60", label: "60 minutes" },
		],
	},
});

export const cfgCustomLfmDaemonAction = register({
	id: "custom.lfm.daemonAction",
	type: "string",
	default: "status",
	ui: {
		tab: "custom",
		group: "Local AI Daemon",
		label: "MLX Daemon Control",
		description: "Live watcher: pick an action to start, stop, restart, or inspect the managed local LFM3 server.",
		options: "runtime",
	},
});

export const cfgCustomSpeechNonCoderPrompt = register({
	id: "custom.speech.nonCoderPrompt",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Non-Coder Speech Prompt",
		description:
			"Rewrite replies in plain everyday English: explain errors/warnings, describe tables and lists aloud, and keep exact counts.",
	},
});

export const cfgCustomSpeechEnableThinking = register({
	id: "custom.speech.enableThinking",
	type: "boolean",
	default: false,
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Speech Rewriter Thinking",
		description:
			"Keep OFF for fast 2-4s rewrites. Turning ON enables thinking with at least 1024 output tokens (slower, higher quality).",
	},
});

export const cfgCustomSpeechTimeoutMs = register({
	id: "custom.speech.timeoutMs",
	type: "number",
	default: 15000,
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Local Speech Timeout",
		description: "Maximum wait for a local speech rewrite before falling back to instant mechanical cleanup.",
		options: [
			{ value: "6000", label: "6 seconds" },
			{ value: "10000", label: "10 seconds" },
			{ value: "15000", label: "15 seconds" },
			{ value: "25000", label: "25 seconds" },
			{ value: "40000", label: "40 seconds" },
		],
	},
});

export const cfgCustomSpeechVoiceMode = register({
	id: "custom.speech.voiceMode",
	type: "enum",
	values: ["single", "dual"] as const,
	default: "single",
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Voice Setup",
		description: "Choose 1 voice for everything, or 2 voices assigned by role (notifications, explanations, alerts).",
		options: [
			{ value: "single", label: "1 Voice (Same voice for everything)" },
			{ value: "dual", label: "2 Voices (Assign voices by role)" },
		],
	},
});

export const cfgCustomSpeechDynamicVoices = register({
	id: "custom.speech.dynamicVoices",
	type: "boolean",
	default: false,
});

export const cfgCustomSpeechRollingContext = register({
	id: "custom.speech.rollingContext",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Short Speech Context (2B Safe)",
		description:
			"Pass one short plain-English sentence from the previous spoken reply so LFM3 resolves pronouns without cluttering its 2B context.",
	},
});

export const cfgCustomSpeechVoice = register({
	id: "custom.speech.voice",
	type: "string",
	default: "",
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Voice (1-Voice Mode)",
		description: "Voice used for all spoken replies when Voice Setup is set to 1 Voice (empty uses Speech Vocalization Voice).",
		condition: "customSpeechSingleVoice",
		options: "runtime",
	},
});

export const cfgCustomSpeechVoiceNotify = register({
	id: "custom.speech.voiceNotify",
	type: "string",
	default: "delia",
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Role: Short Replies & Confirmations",
		description: "Voice for short notifications, confirmations, and status pings (2-Voice Mode).",
		condition: "customSpeechDualVoices",
		options: "runtime",
	},
});

export const cfgCustomSpeechVoiceExplain = register({
	id: "custom.speech.voiceExplain",
	type: "string",
	default: "easton",
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Role: Explanations, Walkthroughs & Tables",
		description: "Voice for longer explanations, walkthroughs, and tables (2-Voice Mode).",
		condition: "customSpeechDualVoices",
		options: "runtime",
	},
});

export const cfgCustomSpeechVoiceAlert = register({
	id: "custom.speech.voiceAlert",
	type: "string",
	default: "easton",
	ui: {
		tab: "custom",
		group: "Speech & Voices",
		label: "Role: Alerts, Warnings & Errors",
		description: "Voice for errors, failures, and warnings (2-Voice Mode).",
		condition: "customSpeechDualVoices",
		options: "runtime",
	},
});

export const cfgCustomThinkingPlainStyle = register({
	id: "custom.thinking.plainStyle",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Thinking Blocks",
		label: "Plain Thinking Style",
		description: "Remove italic highlight styling on main-model thinking blocks (does not affect the small Liquid model).",
	},
});

export const cfgCustomThinkingCollapsedByDefault = register({
	id: "custom.thinking.collapsedByDefault",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Thinking Blocks",
		label: "Collapse Thinking by Default",
		description:
			"Fold main-model thinking blocks behind a clickable '▸ Show thinking' / '▾ Hide thinking' control while streaming and when finished.",
	},
});

export const cfgCustomThinkingTransformEnabled = register({
	id: "custom.thinking.transformEnabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Thinking Blocks",
		label: "LFM3 Thinking Summary / Paraphrase",
		description:
			"Allow local LFM3 to summarize or paraphrase thinking blocks. Turn OFF if fast models swamp local LFM3; spoken replies always take priority.",
	},
});

export const cfgCustomThinkingPreviewLines = register({
	id: "custom.thinking.previewLines",
	type: "number",
	default: 0,
	ui: {
		tab: "custom",
		group: "Thinking Blocks",
		label: "Collapsed Preview Lines",
		description: "How many lines of a folded thinking block to peek under '▸ Show thinking' (0 = clean Gemini-style toggle).",
		options: [
			{ value: "0", label: "Header only (0 lines)" },
			{ value: "1", label: "1 line" },
			{ value: "2", label: "2 lines" },
			{ value: "3", label: "3 lines" },
			{ value: "5", label: "5 lines" },
		],
	},
});

export const cfgCustomSubagentsAtMention = register({
	id: "custom.subagents.atMention",
	type: "boolean",
	default: true,
	ui: {
		tab: "custom",
		group: "Subagents",
		label: "Enable @a: Subagent Mentions",
		description: "Tag subagents directly in your message using @a:tiny, @a:vibe-scout, etc.",
	},
});
