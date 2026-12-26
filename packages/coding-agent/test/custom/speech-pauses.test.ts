import { describe, expect, test } from "bun:test";
import {
	concatPcm,
	makeSilencePcm,
	parsePauseParts,
	stripPauseTags,
} from "../../src/custom/speech-pauses";
import { SpeakableStream } from "../../src/tts/speakable";

describe("parsePauseParts", () => {
	test("parses named and default pauses", () => {
		expect(parsePauseParts("Hello [pause] world")).toEqual([
			{ kind: "text", text: "Hello" },
			{ kind: "pause", ms: 450 },
			{ kind: "text", text: "world" },
		]);
		expect(parsePauseParts("A [pause:short] B [pause:medium] C [pause:long] D")).toEqual([
			{ kind: "text", text: "A" },
			{ kind: "pause", ms: 300 },
			{ kind: "text", text: "B" },
			{ kind: "pause", ms: 450 },
			{ kind: "text", text: "C" },
			{ kind: "pause", ms: 750 },
			{ kind: "text", text: "D" },
		]);
	});

	test("parses ms and seconds and clamps bounds", () => {
		expect(parsePauseParts("A [pause:600ms] B [pause:0.8s] C")).toEqual([
			{ kind: "text", text: "A" },
			{ kind: "pause", ms: 600 },
			{ kind: "text", text: "B" },
			{ kind: "pause", ms: 800 },
			{ kind: "text", text: "C" },
		]);
		expect(parsePauseParts("A [pause:10ms] B [pause:99s] C")).toEqual([
			{ kind: "text", text: "A" },
			{ kind: "pause", ms: 100 },
			{ kind: "text", text: "B" },
			{ kind: "pause", ms: 2000 },
			{ kind: "text", text: "C" },
		]);
	});

	test("drops leading/trailing pauses and merges consecutive pauses", () => {
		expect(parsePauseParts("[pause:long] Hello [pause] [pause:long] world [pause:short]")).toEqual([
			{ kind: "text", text: "Hello" },
			{ kind: "pause", ms: 1200 },
			{ kind: "text", text: "world" },
		]);
		expect(parsePauseParts("A [pause:1500ms] [pause:1500ms] B")).toEqual([
			{ kind: "text", text: "A" },
			{ kind: "pause", ms: 2000 },
			{ kind: "text", text: "B" },
		]);
	});

	test("strips malformed pause tags without leaking the word pause", () => {
		const parts = parsePauseParts("Hello [pause:foo] world");
		expect(parts).toEqual([{ kind: "text", text: "Hello world" }]);
	});
});

describe("silence PCM helpers", () => {
	test("makeSilencePcm produces exact zero-filled sample count", () => {
		const pcm = makeSilencePcm(24000, 500);
		expect(pcm.length).toBe(12000);
		expect(pcm.every(sample => sample === 0)).toBe(true);
	});

	test("concatPcm joins chunks accurately", () => {
		const merged = concatPcm([new Float32Array([1, 2]), new Float32Array(0), new Float32Array([3, 4, 5])]);
		expect(Array.from(merged)).toEqual([1, 2, 3, 4, 5]);
	});
});

describe("stripPauseTags", () => {
	test("removes tags and cleans spacing", () => {
		expect(stripPauseTags("First [pause] , next [pause:long] done [pause:bad].")).toBe("First, next done.");
	});
});

describe("SpeakableStream pause integration", () => {
	test("preserves pause tags in normal prose and drops pause-only lines", () => {
		const stream = new SpeakableStream();
		const out = [...stream.push("First step. [pause:long] Second step.\n[pause]\n"), ...stream.flush()];
		expect(out.some(seg => seg.includes("[pause:long]"))).toBe(true);
		expect(out.some(seg => seg.trim() === "[pause]")).toBe(false);
	});
});
