import { afterEach, describe, expect, test } from "bun:test";
import {
	clearThinkingTransformCache,
	getCachedThinkingTransform,
	requestThinkingTransform,
} from "../../src/custom/thinking-transform";

afterEach(() => {
	clearThinkingTransformCache();
});

describe("requestThinkingTransform", () => {
	test("summarizes thinking, strips <think> tags, and serves subsequent calls from cache", async () => {
		let fetchCalls = 0;
		const fetchImpl = (async () => {
			fetchCalls++;
			return new Response(
				JSON.stringify({
					choices: [
						{ message: { content: "<think>scratch</think>I checked the config and fixed the toggle." } },
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const first = await requestThinkingTransform("Original reasoning trace.", "summary", {
			fetchImpl,
			ensureReady: async () => false,
		});
		expect(first).toEqual({
			mode: "summary",
			status: "ready",
			text: "I checked the config and fixed the toggle.",
		});
		expect(fetchCalls).toBe(1);
		expect(getCachedThinkingTransform("Original reasoning trace.", "summary")?.text).toBe(
			"I checked the config and fixed the toggle.",
		);

		const second = await requestThinkingTransform("Original reasoning trace.", "summary", {
			fetchImpl,
			ensureReady: async () => false,
		});
		expect(second).toEqual(first);
		expect(fetchCalls).toBe(1);
	});

	test("deduplicates concurrent inflight paraphrase requests", async () => {
		let fetchCalls = 0;
		let release!: () => void;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		const fetchImpl = (async () => {
			fetchCalls++;
			await gate;
			return new Response(
				JSON.stringify({ choices: [{ message: { content: "Plain English rewrite." } }] }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const p1 = requestThinkingTransform("Detailed thinking text.", "paraphrase", {
			fetchImpl,
			ensureReady: async () => false,
		});
		const p2 = requestThinkingTransform("Detailed thinking text.", "paraphrase", {
			fetchImpl,
			ensureReady: async () => false,
		});
		release();
		const [r1, r2] = await Promise.all([p1, p2]);
		expect(fetchCalls).toBe(1);
		expect(r1).toEqual(r2);
		expect(r1.text).toBe("Plain English rewrite.");
	});

	test("falls back cleanly without caching failures permanently", async () => {
		let shouldFail = true;
		let fetchCalls = 0;
		const fetchImpl = (async () => {
			fetchCalls++;
			if (shouldFail) {
				throw new Error("connection refused");
			}
			return new Response(
				JSON.stringify({ choices: [{ message: { content: "Recovered summary." } }] }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const fallback = await requestThinkingTransform("Trace needing summary.", "summary", {
			fetchImpl,
			ensureReady: async () => false,
		});
		expect(fallback.status).toBe("fallback");
		expect(fallback.note).toContain("Original");
		expect(getCachedThinkingTransform("Trace needing summary.", "summary")).toBeUndefined();

		shouldFail = false;
		const recovered = await requestThinkingTransform("Trace needing summary.", "summary", {
			fetchImpl,
			ensureReady: async () => false,
		});
		expect(recovered).toEqual({
			mode: "summary",
			status: "ready",
			text: "Recovered summary.",
		});
		expect(fetchCalls).toBe(2);
	});
});
