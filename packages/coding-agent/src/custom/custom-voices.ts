/**
 * Dynamic `.safetensors` scanner for drop-in custom Phonon voices (e.g. `jarvis.safetensors`).
 * Validates safe voice stems so arbitrary paths can never escape `voices/`.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { SubmenuOption } from "../config/settings-defs";
import { TTS_LOCAL_VOICE_OPTIONS, TTS_LOCAL_VOICES } from "../tts/models";

export const SAFE_VOICE_STEM_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

export function isSafeVoiceStem(value: string): boolean {
	return SAFE_VOICE_STEM_RE.test(value);
}

/** Candidate directories where OMP stores Phonon `voices/*.safetensors`. */
export function candidatePhononVoiceDirs(): string[] {
	const dirs: string[] = [];
	const cacheRoot = path.join(os.homedir(), ".omp", "agent", "cache", "tts-models");
	const altRoot = path.join(os.homedir(), ".omp", "cache", "tts-models");
	for (const root of [cacheRoot, altRoot]) {
		try {
			if (!fs.existsSync(root)) continue;
			for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
				if (!entry.isDirectory()) continue;
				const voiceDir = path.join(root, entry.name, "voices");
				if (fs.existsSync(voiceDir)) dirs.push(voiceDir);
			}
		} catch {
			// Ignore unreadable cache dirs.
		}
	}
	return dirs;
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
