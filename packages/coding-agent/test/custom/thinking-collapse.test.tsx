/** @jsxImportSource @oh-my-pi/pi-tui */
import { describe, expect, test } from "bun:test";
import { createRoot, type UiNode } from "@oh-my-pi/pi-tui";
import { paintNode, staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
import { paintCollapsibleThinkingSection, thinkingContentHash } from "../../src/custom/thinking-ui";
import "../../src/ui/styles/messages";

const theme = loadThemeSync("dark");

describe("Gemini-style collapsible thinking", () => {
	test("live thinking defaults to folded '▸ Show thinking · Thinking…' with clickable hit", () => {
		createRoot(dispose => {
			const node = (
				<col role="omp.assistant">
					<section
						key="k0"
						role="omp.thinking.live"
						collapsible
						collapsed
						term={{ live: true, collapsible: true, collapsed: true, spaceAfter: true }}
					>
						<md key="body" text="Internal reasoning line one.\nInternal reasoning line two." stream />
					</section>
					<md key="t1" text="Final spoken answer." />
				</col>
			) as UiNode;
			const block = paintNode(staticEnvironment(theme), node, 80);
			const plainRows = block.rows.map(stripEscapes);
			expect(plainRows[0]).toContain("▸ Show thinking · Thinking…");
			expect(plainRows.join("\n")).not.toContain("Internal reasoning line one.");
			expect(plainRows.join("\n")).toContain("Final spoken answer.");
			expect(block.hits?.some(hit => hit.act === "toggle-thinking:k0" && hit.row === 0)).toBe(true);
			dispose();
		});
	});

	test("finished thinking toggles between '▸ Show thinking (Ns)' and '▾ Hide thinking (Ns)'", () => {
		createRoot(dispose => {
			const folded = (
				<col role="omp.assistant">
					<section
						key="k0"
						role="omp.thinking"
						collapsible
						collapsed
						term={{ live: false, collapsible: true, collapsed: true, took: 4200, spaceAfter: true }}
					>
						<md key="body" text="Step one.\nStep two.\nStep three." />
					</section>
				</col>
			) as UiNode;
			const foldedBlock = paintNode(staticEnvironment(theme), folded, 80);
			const foldedText = foldedBlock.rows.map(stripEscapes).join("\n");
			expect(foldedText).toContain("▸ Show thinking (4s)");
			expect(foldedText).not.toContain("Step one.");
			expect(foldedBlock.hits?.some(hit => hit.act === "toggle-thinking:k0" && hit.row === 0)).toBe(true);

			const expanded = (
				<col role="omp.assistant">
					<section
						key="k0"
						role="omp.thinking"
						collapsible
						collapsed={false}
						term={{ live: false, collapsible: true, collapsed: false, took: 4200, spaceAfter: true }}
					>
						<md key="body" text="Step one.\nStep two.\nStep three." />
					</section>
				</col>
			) as UiNode;
			const expandedBlock = paintNode(staticEnvironment(theme), expanded, 80);
			const expandedText = expandedBlock.rows.map(stripEscapes).join("\n");
			expect(expandedText).toContain("▾ Hide thinking (4s)");
			expect(expandedText).toContain("Step one.");
			expect(expandedBlock.hits?.some(hit => hit.act === "toggle-thinking:k0" && hit.row === 0)).toBe(true);
			dispose();
		});
	});

	test("renders nearby non-overlapping [Original] [Summary] [Paraphrase] mouse hits and fallback retry note", () => {
		createRoot(dispose => {
			const headerBlock = paintNode(
				staticEnvironment(theme),
				(
					<col role="omp.assistant">
						<section
							key="k0"
							role="omp.thinking"
							collapsible
							collapsed
							term={{ live: false, collapsible: true, collapsed: true, took: 3000, viewMode: "original" }}
						>
							<md key="body" text="Original reasoning body." />
						</section>
					</col>
				) as UiNode,
				80,
			);
			const headerLine = stripEscapes(headerBlock.rows[0] ?? "");
			expect(headerLine).toContain("▸ Show thinking (3s)");
			expect(headerLine).toContain("[Original] [Summary] [Paraphrase]");
			const rowHits = (headerBlock.hits ?? []).filter(h => h.row === 0);
			expect(rowHits.map(h => h.act)).toEqual([
				"toggle-thinking:k0",
				"thinking-mode:k0:original",
				"thinking-mode:k0:summary",
				"thinking-mode:k0:paraphrase",
			]);
			for (let i = 1; i < rowHits.length; i++) {
				const prev = rowHits[i - 1]!;
				const curr = rowHits[i]!;
				expect(curr.col).toBeGreaterThanOrEqual(prev.col + prev.width);
			}

			const fallbackBlock = paintNode(
				staticEnvironment(theme),
				(
					<col role="omp.assistant">
						<section
							key="k0"
							role="omp.thinking"
							collapsible
							collapsed={false}
							term={{
								live: false,
								collapsible: true,
								collapsed: false,
								took: 3000,
								viewMode: "summary",
								transformStatus: "fallback",
								transformNote: "LFM3 unavailable — showing Original",
							}}
						>
							<md key="body" text="Original reasoning body." />
						</section>
					</col>
				) as UiNode,
				80,
			);
			const fallbackText = fallbackBlock.rows.map(stripEscapes).join("\n");
			expect(fallbackText).toContain("LFM3 unavailable — showing Original · click pill to retry");
			expect(fallbackText).toContain("Original reasoning body.");
			dispose();
		});
	});

	test("hides pills when transformEnabled is false and makes preview lines clickable", () => {
		const rows: string[] = [];
		const hits: Array<{ row: number; col: number; width: number; height: number; node: UiNode; act?: string }> = [];
		const fakeNode = { kind: "col" } as unknown as UiNode;

		paintCollapsibleThinkingSection({
			node: fakeNode,
			key: "k0",
			term: { live: false, took: 2000, viewMode: "summary" },
			theme,
			width: 80,
			pad: "  ",
			plainStyle: true,
			collapsed: true,
			transformEnabled: false,
			previewLines: 1,
			bodyRows: ["First line", "Second line", "Third line"],
			rows,
			hits,
		});

		const text = rows.map(stripEscapes).join("\n");
		expect(text).toContain("▸ Show thinking (2s)");
		expect(text).not.toContain("[Summary]");
		expect(text).not.toContain("[Paraphrase]");
		expect(text).toContain("First line");
		expect(text).toContain("+2 more lines");
		expect(hits.filter(h => h.act === "toggle-thinking:k0").length).toBe(3); // header + preview line + more line
	});

	test("thinkingContentHash distinguishes partial streaming text from finalized text", () => {
		const partial = thinkingContentHash("Step 1: check config");
		const final = thinkingContentHash("Step 1: check config\nStep 2: verify live TUI.");
		expect(partial).not.toBe(final);
	});
});
