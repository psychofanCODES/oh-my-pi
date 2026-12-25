/**
 * `@a:<subagent>` mention source and prompt delegation helper.
 *
 * Uses a cached snapshot of `discoverAgents(cwd)` so `querySync()` stays
 * instant (<2ms) without blocking the composer. Always emits `@a:<name>`
 * (never `agent://<name>`, which means a live peer handle).
 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import {
	MATCH_TIER,
	type MatchTier,
	type MentionItem,
	type MentionQuery,
	type MentionSource,
	type MentionSourceResult,
	rankedSourceResult,
} from "../autocomplete/mentions/types";
import { settings } from "../config/settings";
import { discoverAgents } from "../task/discovery";
import type { AgentDefinition } from "../task/types";
import { cfgCustomSubagentsAtMention, safeGetCustom } from "./settings";

const MAX_AGENT_ITEMS = 25;
const CACHE_TTL_MS = 60_000;
const SUBAGENT_MENTION_RE = /(?:^|[\s"'`(<=])@a:([a-z0-9][a-z0-9_-]*)/gi;

export interface SubagentMentionHost {
	readonly getCwd: () => string;
	readonly loadAgents?: (cwd: string) => Promise<readonly AgentDefinition[]>;
}

interface AgentSnapshot {
	readonly cwd: string;
	readonly agents: readonly AgentDefinition[];
	readonly loadedAt: number;
}

function matchTierFor(name: string, query: string): MatchTier {
	if (!query) return MATCH_TIER.Medium;
	const lower = name.toLowerCase();
	if (lower === query) return MATCH_TIER.Exact;
	if (lower.startsWith(query)) return MATCH_TIER.Strong;
	if (lower.includes(query)) return MATCH_TIER.Medium;
	return MATCH_TIER.None;
}

function buildAgentItem(agent: AgentDefinition, tier: MatchTier): MentionItem {
	const token = `@a:${agent.name}`;
	const detail = agent.description ?? "";
	return {
		category: "agents",
		tier,
		value: token,
		insertText: token,
		appendSpace: true,
		label: agent.name,
		description: detail,
		nativeDetail: detail,
		icon: currentTheme().symbols.symbol("mention.session"),
		iconName: "bot",
		pickerItem: {
			id: `agent:${agent.name}`,
			label: agent.name,
			...(detail ? { detail } : {}),
			icon: "bot",
			facts: { meta: token },
		},
	};
}

/** Subagent mention source (`@a:`). */
export class SubagentMentionSource implements MentionSource {
	readonly id = "agents" as const;
	readonly label = "Agents";

	readonly #host: SubagentMentionHost;
	#snapshot: AgentSnapshot | undefined;
	#inflight: { cwd: string; promise: Promise<AgentSnapshot> } | undefined;

	constructor(host: SubagentMentionHost) {
		this.#host = host;
	}

	warm(): void {
		if (!safeGetCustom(() => cfgCustomSubagentsAtMention.get(settings), true)) return;
		const cwd = this.#host.getCwd();
		if (!this.#isFresh(cwd)) void this.#refresh(cwd);
	}

	#isFresh(cwd: string): boolean {
		return this.#snapshot?.cwd === cwd && Date.now() - this.#snapshot.loadedAt < CACHE_TTL_MS;
	}

	#refresh(cwd: string): Promise<AgentSnapshot> {
		if (this.#inflight?.cwd === cwd) return this.#inflight.promise;
		const loader = this.#host.loadAgents ?? (async (dir: string) => (await discoverAgents(dir)).agents);
		const promise = loader(cwd)
			.catch(() => [] as AgentDefinition[])
			.then(agents => {
				const snap: AgentSnapshot = { cwd, agents, loadedAt: Date.now() };
				this.#snapshot = snap;
				return snap;
			})
			.finally(() => {
				if (this.#inflight?.promise === promise) this.#inflight = undefined;
			});
		this.#inflight = { cwd, promise };
		return promise;
	}

	#rank(agents: readonly AgentDefinition[], rawQuery: string): MentionSourceResult {
		const query = rawQuery.trim().toLowerCase();
		const ranked: { item: MentionItem; tier: MatchTier }[] = [];
		for (const agent of agents) {
			const tier = matchTierFor(agent.name, query);
			if (tier === MATCH_TIER.None) continue;
			ranked.push({ item: buildAgentItem(agent, tier), tier });
		}
		ranked.sort((a, b) => a.tier - b.tier || a.item.label.localeCompare(b.item.label));
		return rankedSourceResult("agents", ranked, MAX_AGENT_ITEMS, { available: true });
	}

	querySync(q: MentionQuery): MentionSourceResult {
		if (!safeGetCustom(() => cfgCustomSubagentsAtMention.get(settings), true)) {
			return { category: "agents", items: [], bestTier: MATCH_TIER.None, total: 0, available: false };
		}
		const cwd = this.#host.getCwd();
		if (!this.#isFresh(cwd)) void this.#refresh(cwd);
		const agents = this.#snapshot?.cwd === cwd ? this.#snapshot.agents : [];
		return this.#rank(agents, q.query);
	}

	async queryAsync(q: MentionQuery, signal: AbortSignal): Promise<MentionSourceResult | null> {
		if (!safeGetCustom(() => cfgCustomSubagentsAtMention.get(settings), true)) return null;
		const cwd = this.#host.getCwd();
		if (this.#isFresh(cwd) || signal.aborted) return null;
		const snap = await this.#refresh(cwd);
		if (signal.aborted) return null;
		return this.#rank(snap.agents, q.query);
	}
}

/** Extract unique subagent names tagged with `@a:<name>` in user text. */
export function extractSubagentMentions(text: string): string[] {
	const found = new Set<string>();
	SUBAGENT_MENTION_RE.lastIndex = 0;
	for (;;) {
		const match = SUBAGENT_MENTION_RE.exec(text);
		if (!match) break;
		const name = match[1]?.trim();
		if (name) found.add(name);
	}
	return [...found];
}

/** Build a quiet developer directive instructing the main model to delegate to tagged subagent(s). */
export function buildSubagentMentionMessage(agents: readonly string[]): AgentMessage {
	const list = agents.map(name => `\`task(agent: "${name}", ...)\``).join(", ");
	const label = agents.map(name => `@a:${name}`).join(", ");
	return {
		role: "custom",
		customType: "subagent-mention",
		content: `The user explicitly tagged subagent(s) ${label}. Delegate the relevant work by calling ${list}.`,
		display: false,
		timestamp: Date.now(),
	};
}
