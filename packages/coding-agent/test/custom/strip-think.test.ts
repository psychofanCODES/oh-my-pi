import { describe, expect, test } from "bun:test";
import { stripThinkForSpeech } from "../../src/custom/strip-think";

describe("stripThinkForSpeech", () => {
	test("passes normal text through trimmed", () => {
		expect(stripThinkForSpeech("  All 10 files are ready.  ")).toBe("All 10 files are ready.");
	});

	test("strips paired <think> blocks case-insensitively", () => {
		expect(stripThinkForSpeech("<THINK>\nstep 1\nstep 2\n</think>\nDone with 3 songs.")).toBe("Done with 3 songs.");
	});

	test("strips implied-open text before orphan </think>", () => {
		expect(stripThinkForSpeech("hidden reasoning first</think>Here is the clean summary.")).toBe(
			"Here is the clean summary.",
		);
	});

	test("handles multiple orphan </think> tags by keeping text after the last one", () => {
		expect(stripThinkForSpeech("a</think>b</think>Final spoken line.")).toBe("Final spoken line.");
	});

	test("strips unclosed truncated <think> and returns null when empty", () => {
		expect(stripThinkForSpeech("<think>still reasoning when max tokens hit")).toBeNull();
	});

	test("keeps valid prefix before an unclosed trailing <think>", () => {
		expect(stripThinkForSpeech("First part spoken.<think>truncated tail")).toBe("First part spoken.");
	});

	test("returns null for empty or whitespace-only results", () => {
		expect(stripThinkForSpeech("   ")).toBeNull();
		expect(stripThinkForSpeech("<think>only thoughts</think>  ")).toBeNull();
	});
});
