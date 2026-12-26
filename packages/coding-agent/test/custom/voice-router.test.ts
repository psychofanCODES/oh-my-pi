import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "../../src/config/settings";
import { discoverDropInVoiceNames, isSafeVoiceStem } from "../../src/custom/custom-voices";
import {
	cfgCustomSpeechDynamicVoices,
	cfgCustomSpeechVoice,
	cfgCustomSpeechVoiceAlert,
	cfgCustomSpeechVoiceExplain,
	cfgCustomSpeechVoiceMode,
	cfgCustomSpeechVoiceNotify,
} from "../../src/custom/settings";
import { classifySpeechCategory, resolveDynamicVoice } from "../../src/custom/voice-router";

describe("classifySpeechCategory", () => {
	test("respects explicit category override", () => {
		expect(classifySpeechCategory("Short ok.", "alert")).toBe("alert");
		expect(classifySpeechCategory("Error: nope", "notify")).toBe("notify");
	});

	test("routes errors and warnings to alert", () => {
		expect(classifySpeechCategory("Error: failed to connect to server.")).toBe("alert");
		expect(classifySpeechCategory("Warning: disk space is low.")).toBe("alert");
	});

	test("routes short single-line confirmations to notify", () => {
		expect(classifySpeechCategory("All done, saved cleanly.")).toBe("notify");
	});

	test("routes longer or multi-line explanations to explain", () => {
		expect(classifySpeechCategory("First line.\nSecond line.")).toBe("explain");
		expect(classifySpeechCategory("a".repeat(200))).toBe("explain");
	});
});

describe("resolveDynamicVoice", () => {
	test("uses single voice in 1-Voice mode", () => {
		const s = Settings.isolated({
			[cfgCustomSpeechVoiceMode.id]: "single",
			[cfgCustomSpeechVoice.id]: "jarvis",
			[cfgCustomSpeechVoiceNotify.id]: "delia",
		});
		expect(resolveDynamicVoice("All done.", s, "easton")).toBe("jarvis");
		expect(resolveDynamicVoice("Error: boom", s, "easton")).toBe("jarvis");
	});

	test("routes by role in 2-Voice mode without silent override from custom.speech.voice", () => {
		const s = Settings.isolated({
			[cfgCustomSpeechVoiceMode.id]: "dual",
			[cfgCustomSpeechDynamicVoices.id]: true,
			[cfgCustomSpeechVoice.id]: "jarvis",
			[cfgCustomSpeechVoiceNotify.id]: "delia",
			[cfgCustomSpeechVoiceExplain.id]: "easton",
			[cfgCustomSpeechVoiceAlert.id]: "arthur",
		});
		expect(resolveDynamicVoice("All done.", s, "easton")).toBe("delia");
		expect(resolveDynamicVoice("Line one.\nLine two.", s, "delia")).toBe("easton");
		expect(resolveDynamicVoice("Error: connection failed.", s, "delia")).toBe("arthur");
	});
});

describe("isSafeVoiceStem", () => {
	test("accepts clean voice names and rejects path traversal", () => {
		expect(isSafeVoiceStem("jarvis")).toBe(true);
		expect(isSafeVoiceStem("jarvis_v2-clean")).toBe(true);
		expect(isSafeVoiceStem("../evil")).toBe(false);
		expect(isSafeVoiceStem("dir/jarvis")).toBe(false);
		expect(isSafeVoiceStem("")).toBe(false);
	});
});

describe("discoverDropInVoiceNames", () => {
	test("finds custom .safetensors voices and ignores built-in or unsafe stems", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-voice-test-"));
		try {
			fs.writeFileSync(path.join(dir, "jarvis.safetensors"), "");
			fs.writeFileSync(path.join(dir, "delia.safetensors"), "");
			fs.writeFileSync(path.join(dir, "bad name.safetensors"), "");
			fs.writeFileSync(path.join(dir, "notes.txt"), "");
			expect(discoverDropInVoiceNames([dir])).toEqual(["jarvis"]);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
