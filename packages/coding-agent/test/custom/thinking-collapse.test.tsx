/** @jsxImportSource @oh-my-pi/pi-tui */
import { describe, expect, test } from "bun:test";
import { createRoot, type UiNode } from "@oh-my-pi/pi-tui";
import { paintNode, staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { loadThemeSync } from "@oh-my-pi/pi-tui/theme/loader";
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
			const block = paintNode(staticEnvironment(theme), node, 60);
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
			const foldedBlock = paintNode(staticEnvironment(theme), folded, 60);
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
			const expandedBlock = paintNode(staticEnvironment(theme), expanded, 60);
			const expandedText = expandedBlock.rows.map(stripEscapes).join("\n");
			expect(expandedText).toContain("▾ Hide thinking (4s)");
			expect(expandedText).toContain("Step one.");
			expect(expandedBlock.hits?.some(hit => hit.act === "toggle-thinking:k0" && hit.row === 0)).toBe(true);
			dispose();
		});
	});
});
