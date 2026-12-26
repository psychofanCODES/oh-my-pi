import { afterEach, describe, expect, test } from "bun:test";
import {
	beginSpeechPriority,
	beginThinkingTransform,
	isSpeechPriorityActive,
	isThinkingTransformActive,
	resetLfmPriorityForTest,
} from "../../src/custom/lfm-priority";
import {
	clearThinkingTransformCache,
	requestThinkingTransform,
} from "../../src/custom/thinking-transform";
import { extractLastTwoSentences } from "../../src/tts/vocalizer";

afterEach(() => {
	resetLfmPriorityForTest();
	clearThinkingTransformCache();
});

describe("LFM3 speech priority arbiter", () => {
	test("tracks active speech priority and releases idempotently", () => {
		expect(isSpeechPriorityActive()).toBe(false);
		const rel1 = beginSpeechPriority();
		const rel2 = beginSpeechPriority();
		expect(isSpeechPriorityActive()).toBe(true);
		rel1();
		rel1(); // idempotent
		expect(isSpeechPriorityActive()).toBe(true);
		rel2();
		expect(isSpeechPriorityActive()).toBe(false);
	});

	test("thinking transform yields immediately when speech priority is active", async () => {
		const release = beginSpeechPriority();
		let fetchCalls = 0;
		const res = await requestThinkingTransform("Some long reasoning.", "summary", {
			fetchImpl: (async () => {
				fetchCalls += 1;
				return new Response("{}", { status: 200 });
			}) as unknown as typeof fetch,
			ensureReady: async () => false,
		});
		release();
		expect(fetchCalls).toBe(0);
		expect(res.status).toBe("fallback");
		expect(res.note?.toLowerCase()).toContain("priority");
	});

	test("in-flight thinking transform aborts when spoken reply starts and tracks active state", async () => {
		let seenAborted = false;
		const promise = requestThinkingTransform("Reasoning trace to summarize.", "paraphrase", {
			fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
				expect(isThinkingTransformActive()).toBe(true);
				return await new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						seenAborted = true;
						reject(new DOMException("Aborted", "AbortError"));
					});
				});
			}) as unknown as typeof fetch,
			ensureReady: async () => false,
		});

		await Bun.sleep(10);
		const releaseSpeech = beginSpeechPriority();
		const result = await promise;
		releaseSpeech();

		expect(seenAborted).toBe(true);
		expect(isThinkingTransformActive()).toBe(false);
		expect(result.status).toBe("fallback");
		expect(result.note?.toLowerCase()).toContain("yielded");
	});
});

describe("extractLastTwoSentences", () => {
	test("keeps last two readable sentences and strips markdown/code fences", () => {
		const raw = [
			"### Heading",
			"First sentence done. ```ts\nconst x = 1;\n```",
			"Second sentence has **bold** text. Third sentence is the latest one!",
		].join("\n");
		const out = extractLastTwoSentences(raw);
		expect(out).toBe("Second sentence has bold text. Third sentence is the latest one!");
	});
});
