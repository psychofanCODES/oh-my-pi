#!/usr/bin/env bun
/**
 * Live visual TUI QA runner powered by OMP's native `.omp/tools/tui.ts`
 * (real PTY + kitty-vt-wasm + @napi-rs/canvas PNG screenshots).
 *
 * Usage:
 *   bun scripts/david-tui-qa.ts --bin "$HOME/.local/bin/omp-dave" --out "./qa-out" [--overlay "..."] [--prompt "..."]
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import tuiFactory, { type TuiParams } from "../.omp/tools/tui";

function parseArgs(argv: string[]) {
	const out: { bin: string; outDir: string; overlay?: string; prompt?: string; cwd?: string } = {
		bin: path.join(os.homedir(), ".local/bin/omp-dave"),
		outDir: path.join(os.tmpdir(), `omp-tui-qa-${Date.now()}`),
	};
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i];
		const val = argv[i + 1];
		if (flag === "--bin" && val) {
			out.bin = val;
			i++;
		} else if (flag === "--out" && val) {
			out.outDir = val;
			i++;
		} else if (flag === "--overlay" && val) {
			out.overlay = val;
			i++;
		} else if (flag === "--prompt" && val) {
			out.prompt = val;
			i++;
		} else if (flag === "--cwd" && val) {
			out.cwd = val;
			i++;
		}
	}
	return out;
}

function makeFakeZod() {
	const node = {
		describe: () => node,
		optional: () => node,
	};
	return {
		object: () => node,
		string: () => node,
		boolean: () => node,
		number: () => node,
		array: () => node,
	};
}

function textOf(result: { content: Array<{ type: string; text?: string }> }): string {
	return result.content
		.filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
		.map(c => c.text)
		.join("\n");
}

async function saveShot(
	tool: ReturnType<typeof tuiFactory>,
	name: string,
	outDir: string,
	filename: string,
): Promise<string> {
	const res = await tool.execute("qa", { op: "shot", name } satisfies TuiParams);
	const img = res.content.find(
		(c): c is { type: "image"; data: string; mimeType: string } => c.type === "image" && typeof c.data === "string",
	);
	if (!img) {
		throw new Error(`No PNG image returned for ${filename}`);
	}
	const target = path.join(outDir, filename);
	fs.writeFileSync(target, Buffer.from(img.data, "base64"));
	return target;
}

async function main() {
	const args = parseArgs(process.argv.slice(2));
	fs.mkdirSync(args.outDir, { recursive: true });
	const cwd = args.cwd ?? process.cwd();

	const tool = tuiFactory({ cwd, zod: makeFakeZod() });
	const name = "qa";
	const launchArgs: string[] = [];
	if (args.overlay && fs.existsSync(args.overlay)) {
		launchArgs.push("--config", args.overlay);
	}
	if (args.prompt && fs.existsSync(args.prompt)) {
		launchArgs.push(`--append-system-prompt=${args.prompt}`, "--agent-name=coordinator");
	}

	const report: Record<string, unknown> = {
		bin: args.bin,
		cwd,
		startedAt: new Date().toISOString(),
		checks: {},
		screenshots: [],
		status: "FAIL",
	};
	const screenshots: string[] = [];
	const checks: Record<string, unknown> = {};

	try {
		await tool.execute("qa", {
			op: "start",
			name,
			bin: args.bin,
			args: launchArgs,
			cols: 120,
			rows: 40,
			timeout: 15000,
		} satisfies TuiParams);

		// Give OMP a moment to finish drawing the initial frame & load extensions.
		await Bun.sleep(3500);
		const bootScreen = textOf(await tool.execute("qa", { op: "screen", name } satisfies TuiParams));
		checks.bootHasContent = bootScreen.trim().length > 20;
		checks.bootNoCrash = !/UnhandledPromiseRejection|FATAL ERROR|SyntaxError|ReferenceError/i.test(bootScreen);
		screenshots.push(await saveShot(tool, name, args.outDir, "01-boot-120x40.png"));

		// Small terminal resize check (80x24)
		await tool.execute("qa", { op: "resize", name, cols: 80, rows: 24 } satisfies TuiParams);
		await Bun.sleep(800);
		const smallScreen = textOf(await tool.execute("qa", { op: "screen", name } satisfies TuiParams));
		checks.smallResizeRendered = smallScreen.trim().length > 10;
		screenshots.push(await saveShot(tool, name, args.outDir, "02-resize-80x24.png"));

		// Large terminal resize check (160x50)
		await tool.execute("qa", { op: "resize", name, cols: 160, rows: 50 } satisfies TuiParams);
		await Bun.sleep(800);
		const largeScreen = textOf(await tool.execute("qa", { op: "screen", name } satisfies TuiParams));
		checks.largeResizeRendered = largeScreen.trim().length > 10;
		screenshots.push(await saveShot(tool, name, args.outDir, "03-resize-160x50.png"));

		// Back to 120x40 and open /settings -> navigate to Custom tab
		await tool.execute("qa", { op: "resize", name, cols: 120, rows: 40 } satisfies TuiParams);
		await Bun.sleep(600);
		await tool.execute("qa", { op: "type", name, text: "/settings" } satisfies TuiParams);
		await Bun.sleep(300);
		await tool.execute("qa", { op: "keys", name, keys: "enter" } satisfies TuiParams);
		await Bun.sleep(1500);
		const settingsScreen = textOf(await tool.execute("qa", { op: "screen", name } satisfies TuiParams));
		checks.settingsOpened = /settings|appearance|behavior|custom/i.test(settingsScreen);
		screenshots.push(await saveShot(tool, name, args.outDir, "04-settings-open.png"));

		// Step across tabs with Right Arrow (←/→ switches tabs in OMP Settings) until "Custom" tab appears.
		let foundCustomTab = /LFM3 Thinking Summary|MLX Idle Unload|Short Speech Context|Voice Setup/i.test(settingsScreen);
		for (let i = 0; i < 16 && !foundCustomTab; i++) {
			await tool.execute("qa", { op: "keys", name, keys: "right" } satisfies TuiParams);
			await Bun.sleep(250);
			const scr = textOf(await tool.execute("qa", { op: "screen", name } satisfies TuiParams));
			if (/LFM3 Thinking Summary|MLX Idle Unload|Short Speech Context|Voice Setup|Collapse Thinking/i.test(scr)) {
				foundCustomTab = true;
				break;
			}
		}
		checks.customTabVisible = foundCustomTab;
		screenshots.push(await saveShot(tool, name, args.outDir, "05-settings-custom.png"));

		// Close settings cleanly
		await tool.execute("qa", { op: "keys", name, keys: "escape" } satisfies TuiParams);
		await Bun.sleep(400);

		const allPassed = Object.values(checks).every(v => v === true);
		report.checks = checks;
		report.screenshots = screenshots;
		report.status = allPassed ? "VERIFIED" : "CHECK_REQUIRED";
		fs.writeFileSync(path.join(args.outDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
		console.log(JSON.stringify(report, null, 2));
		if (!allPassed) process.exitCode = 1;
	} finally {
		try {
			await tool.execute("qa", { op: "stop", name } satisfies TuiParams);
		} catch {
			// Best-effort cleanup.
		}
		tool.onSession?.({ reason: "shutdown" });
	}
}

main().catch(err => {
	console.error(err);
	process.exit(1);
});
