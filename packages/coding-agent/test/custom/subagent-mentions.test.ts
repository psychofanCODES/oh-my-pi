import { describe, expect, test } from "bun:test";
import { parseMentionQuery } from "../../src/autocomplete/mentions/parse";
import { buildSubagentMentionMessage, extractSubagentMentions } from "../../src/custom/subagent-mentions";
import { extractFileMentions } from "../../src/utils/file-mentions";

describe("@a: subagent mentions", () => {
	test("parseMentionQuery locks @a:tiny to agents category", () => {
		const parsed = parseMentionQuery("@a:tiny");
		expect(parsed).not.toBeNull();
		expect(parsed?.syntaxLock).toBe("agents");
		expect(parsed?.query).toBe("tiny");
	});

	test("extractFileMentions skips @a: mentions while keeping file mentions", () => {
		expect(extractFileMentions("ask @a:tiny to check @src/app.ts please")).toEqual(["src/app.ts"]);
		expect(extractFileMentions("@a:")).toEqual([]);
	});

	test("extractSubagentMentions deduplicates tagged subagents", () => {
		expect(extractSubagentMentions("use @a:tiny and @a:vibe-scout then @a:tiny again")).toEqual([
			"tiny",
			"vibe-scout",
		]);
	});

	test("buildSubagentMentionMessage produces task delegation directive", () => {
		const msg = buildSubagentMentionMessage(["tiny", "vibe-scout"]);
		expect(msg.role).toBe("custom");
		if (msg.role === "custom") {
			expect(msg.content).toContain('task(agent: "tiny"');
			expect(msg.content).toContain('task(agent: "vibe-scout"');
			expect(msg.content).not.toContain("agent://");
		}
	});
});
