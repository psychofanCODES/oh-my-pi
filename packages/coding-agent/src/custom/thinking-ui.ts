/**
 * Hardened collapsible-thinking renderer and mouse hit-zone helper.
 *
 * Kept isolated under `src/custom/` so upstream diffs in
 * `ui/styles/messages/assistant.ts` stay minimal across rebases.
 */
import type { UiNode } from "@oh-my-pi/pi-tui";
import type { Hit } from "@oh-my-pi/pi-tui/term/paint";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import type { Theme } from "@oh-my-pi/pi-tui/theme/contract";
import type { ThinkingViewMode } from "./thinking-transform";

export interface ThinkingSectionTerm {
	spaceAfter?: boolean;
	collapsed?: boolean;
	took?: number;
	live?: boolean;
	collapsible?: boolean;
	viewMode?: ThinkingViewMode;
	transformStatus?: "loading" | "ready" | "fallback";
	transformNote?: string;
}

export interface PaintThinkingOptions {
	node: UiNode;
	key: string;
	term: ThinkingSectionTerm;
	theme: Theme;
	width: number;
	pad: string;
	plainStyle: boolean;
	collapsed: boolean;
	transformEnabled: boolean;
	previewLines: number;
	bodyRows: readonly string[];
	hoveredAct?: string;
	rows: string[];
	hits: Hit[];
}

export function thinkingContentHash(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return `${text.length}:${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function paintCollapsibleThinkingSection(opts: PaintThinkingOptions): boolean {
	const {
		node,
		key,
		term,
		theme,
		width,
		pad,
		plainStyle,
		collapsed,
		transformEnabled,
		previewLines,
		bodyRows,
		hoveredAct,
		rows,
		hits,
	} = opts;

	const isLive = term.live === true;
	const toggleAct = `toggle-thinking:${key}`;
	const tookSeconds = typeof term.took === "number" && term.took > 0 ? Math.max(0, Math.round(term.took / 1000)) : 0;
	const statusSuffix = isLive ? " · Thinking…" : tookSeconds > 0 ? ` (${tookSeconds}s)` : "";
	const chevron = collapsed ? "▸" : "▾";
	const actionLabel = collapsed ? "Show thinking" : "Hide thinking";
	const loadingSuffix = term.transformStatus === "loading" ? " · working…" : "";
	const headerLabel = `${chevron} ${actionLabel}${statusSuffix}${loadingSuffix}`;
	const isHeaderHovered = hoveredAct === toggleAct;
	const headerText = isHeaderHovered
		? theme.fg("accent", headerLabel)
		: plainStyle
			? theme.fg("muted", headerLabel)
			: theme.fg("thinkingText", headerLabel);

	const headerWidth = visibleWidth(headerLabel);
	const padWidth = pad.length;
	const currentMode: ThinkingViewMode = transformEnabled ? (term.viewMode ?? "original") : "original";
	const modeItems: readonly { id: ThinkingViewMode; label: string }[] = [
		{ id: "original", label: "[Original]" },
		{ id: "summary", label: "[Summary]" },
		{ id: "paraphrase", label: "[Paraphrase]" },
	];
	const gapBetweenPills = 1;
	const pillGapFromHeader = 3;
	const pillsTotalWidth =
		modeItems.reduce((sum, item) => sum + visibleWidth(item.label), 0) +
		gapBetweenPills * (modeItems.length - 1);
	const inlinePills = transformEnabled && padWidth + headerWidth + pillGapFromHeader + pillsTotalWidth <= width;

	const renderPillsAt = (rowIdx: number, startCol: number): string => {
		let cursorCol = startCol;
		const parts: string[] = [];
		for (let i = 0; i < modeItems.length; i++) {
			const item = modeItems[i]!;
			const act = `thinking-mode:${key}:${item.id}`;
			const w = visibleWidth(item.label);
			hits.push({
				row: rowIdx,
				col: cursorCol,
				width: w,
				height: 1,
				node,
				act,
			});
			const active = currentMode === item.id;
			const hovered = hoveredAct === act;
			parts.push(active || hovered ? theme.fg("accent", item.label) : theme.fg("dim", item.label));
			cursorCol += w;
			if (i < modeItems.length - 1) {
				parts.push(" ");
				cursorCol += gapBetweenPills;
			}
		}
		return parts.join("");
	};

	// Forgiving hit zone: entire header row up to the pill strip (never overlapping pills).
	const headerRowIdx = rows.length;
	if (inlinePills) {
		const pillStartCol = padWidth + headerWidth + pillGapFromHeader;
		hits.push({
			row: headerRowIdx,
			col: 0,
			width: pillStartCol,
			height: 1,
			node,
			act: toggleAct,
		});
		rows.push(`${pad}${headerText}${" ".repeat(pillGapFromHeader)}${renderPillsAt(headerRowIdx, pillStartCol)}`);
	} else {
		hits.push({
			row: headerRowIdx,
			col: 0,
			width: width,
			height: 1,
			node,
			act: toggleAct,
		});
		rows.push(`${pad}${headerText}`);
		if (transformEnabled) {
			const pillRowIdx = rows.length;
			rows.push(`${pad}${renderPillsAt(pillRowIdx, padWidth)}`);
		}
	}

	if (!collapsed && transformEnabled && term.transformStatus === "fallback" && term.transformNote) {
		const noteText = term.transformNote.toLowerCase().includes("retry")
			? term.transformNote
			: `${term.transformNote} · click pill to retry`;
		rows.push(`${pad}${theme.fg("dim", noteText)}`);
	}

	if (collapsed) {
		const clampedPreview = Math.max(0, previewLines);
		const shown = clampedPreview > 0 ? bodyRows.slice(0, clampedPreview) : [];
		for (const row of shown) {
			hits.push({
				row: rows.length,
				col: 0,
				width,
				height: 1,
				node,
				act: toggleAct,
			});
			rows.push(row);
		}
		const hiddenCount = bodyRows.length - shown.length;
		if (hiddenCount > 0 && clampedPreview > 0) {
			hits.push({
				row: rows.length,
				col: 0,
				width,
				height: 1,
				node,
				act: toggleAct,
			});
			rows.push(
				`${pad}${theme.fg("dim", `… +${hiddenCount} more ${hiddenCount === 1 ? "line" : "lines"} (click to expand)`)}`,
			);
		}
		return true;
	}

	rows.push(...bodyRows);
	return bodyRows.length > 0 || true;
}
