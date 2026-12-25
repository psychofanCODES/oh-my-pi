/**
 * Dynamic `.safetensors` scanner for drop-in custom Phonon voices (e.g. `jarvis.safetensors`).
 * Validates safe voice stems so arbitrary paths can never escape `voices/`.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getTinyModelsCacheDir } from "@oh-my-pi/pi-utils";
import type { SubmenuOption } from "../config/settings-defs";
import { getTtsModelDir } from "../tts/checkpoint";
import { TTS_LOCAL_MODELS, TTS_LOCAL_VOICE_OPTIONS, TTS_LOCAL_VOICES } from "../tts/models";

export const SAFE_VOICE_STEM_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export function isSafeVoiceStem(value: string): boolean {
	return SAFE_VOICE_STEM_RE.test(value);
}

/** Candidate directories where OMP actually stores Phonon `voices/*.safetensors`. */
export function candidatePhononVoiceDirs(): string[] {
	const dirs = new Set<string>();
	for (const spec of TTS_LOCAL_MODELS) {
		const voiceDir = path.join(getTtsModelDir(spec), "voices");
		if (fs.existsSync(voiceDir)) dirs.add(voiceDir);
	}
	const ttsRoot = path.join(getTinyModelsCacheDir(), "tts");
	try {
		if (fs.existsSync(ttsRoot)) {
			for (const entry of fs.readdirSync(ttsRoot, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const voiceDir = path.join(ttsRoot, entry.name, "voices");
				if (fs.existsSync(voiceDir)) dirs.add(voiceDir);
			}
		}
	} catch {
		// Ignore unreadable cache dirs.
	}
	return [...dirs];
}

export function discoverDropInVoiceNames(dirs: readonly string[] = candidatePhononVoiceDirs()): string[] {
	const builtIn = new Set(TTS_LOCAL_VOICES.map(v => v.id.toLowerCase()));
	const found = new Set<string>();
	for (const dir of dirs) {
		try {
			if (!fs.existsSync(dir)) continue;
			for (const entry of fs.readdirSync(dir)) {
				if (!entry.endsWith(".safetensors")) continue;
				const stem = entry.slice(0, -".safetensors".length);
				if (!isSafeVoiceStem(stem)) continue;
				if (!builtIn.has(stem.toLowerCase())) found.add(stem);
			}
		} catch {
			// Ignore unreadable dirs.
		}
	}
	return [...found].sort((a, b) => a.localeCompare(b));
}

export function hasVoiceFileInDir(modelDir: string, voice: string): boolean {
	if (!isSafeVoiceStem(voice)) return false;
	const candidate = path.join(modelDir, "voices", `${voice}.safetensors`);
	try {
		return fs.statSync(candidate).isFile();
	} catch {
		return false;
	}
}

export function buildVoiceRuntimeOptions(includeEmptyDefault = false): SubmenuOption[] {
	const dropIns = discoverDropInVoiceNames().map(name => ({
		value: name,
		label: `${name} (custom drop-in)`,
	}));
	const options: SubmenuOption[] = [...TTS_LOCAL_VOICE_OPTIONS, ...dropIns];
	if (includeEmptyDefault) {
		return [{ value: "", label: "None (use standard / dynamic voice)" }, ...options];
	}
	return options;
}
