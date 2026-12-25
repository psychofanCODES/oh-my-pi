import { describe, expect, test } from "bun:test";
import { isSafeVoiceStem } from "../../src/custom/custom-voices";
import { classifySpeechCategory } from "../../src/custom/voice-router";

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

describe("isSafeVoiceStem", () => {
	test("accepts clean voice names and rejects path traversal", () => {
		expect(isSafeVoiceStem("jarvis")).toBe(true);
		expect(isSafeVoiceStem("jarvis_v2-clean")).toBe(true);
		expect(isSafeVoiceStem("../evil")).toBe(false);
		expect(isSafeVoiceStem("dir/jarvis")).toBe(false);
		expect(isSafeVoiceStem("")).toBe(false);
	});
});
