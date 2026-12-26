import { beforeEach, describe, expect, test } from "bun:test";
import { Settings } from "../../src/config/settings";
import {
	resetComposeWakeThrottle,
	shouldWakeLfmForDraft,
	wakeLfmOnCompose,
	warmLfmOnStartup,
} from "../../src/custom/lfm-daemon-client";

describe("warmLfmOnStartup", () => {
	test("starts MLX daemon with configured idleMinutes when backend=mlx and autoStart=true", () => {
		const calls: number[] = [];
		const ok = warmLfmOnStartup(
			Settings.isolated({
				"custom.lfm.backend": "mlx",
				"custom.lfm.autoStart": true,
				"custom.lfm.idleMinutes": 30,
			}),
			async idle => {
				calls.push(idle);
				return true;
			},
		);
		expect(ok).toBe(true);
		expect(calls).toEqual([30]);
	});

	test("does not start when autoStart is false", () => {
		const calls: number[] = [];
		const ok = warmLfmOnStartup(
			Settings.isolated({
				"custom.lfm.backend": "mlx",
				"custom.lfm.autoStart": false,
				"custom.lfm.idleMinutes": 15,
			}),
			async idle => {
				calls.push(idle);
				return true;
			},
		);
		expect(ok).toBe(false);
		expect(calls).toEqual([]);
	});

	test("does not start when backend is ollama", () => {
		const calls: number[] = [];
		const ok = warmLfmOnStartup(
			Settings.isolated({
				"custom.lfm.backend": "ollama",
				"custom.lfm.autoStart": true,
				"custom.lfm.idleMinutes": 15,
			}),
			async idle => {
				calls.push(idle);
				return true;
			},
		);
		expect(ok).toBe(false);
		expect(calls).toEqual([]);
	});

	test("swallows async starter rejections without crashing", async () => {
		const ok = warmLfmOnStartup(
			Settings.isolated({
				"custom.lfm.backend": "mlx",
				"custom.lfm.autoStart": true,
				"custom.lfm.idleMinutes": 10,
			}),
			async () => {
				throw new Error("boom");
			},
		);
		expect(ok).toBe(true);
		await Bun.sleep(10);
	});
});

describe("shouldWakeLfmForDraft", () => {
	test("triggers only on empty to non-empty prompt transition", () => {
		expect(shouldWakeLfmForDraft("", "h")).toBe(true);
		expect(shouldWakeLfmForDraft(undefined, "h")).toBe(true);
		expect(shouldWakeLfmForDraft("   ", "h")).toBe(true);
		expect(shouldWakeLfmForDraft("h", "he")).toBe(false);
		expect(shouldWakeLfmForDraft("he", "hello")).toBe(false);
		expect(shouldWakeLfmForDraft("hello", "")).toBe(false);
		expect(shouldWakeLfmForDraft("", "   ")).toBe(false);
		expect(shouldWakeLfmForDraft("", "new prompt")).toBe(true);
	});

	test("ignores direct bash shell drafts starting with !", () => {
		expect(shouldWakeLfmForDraft("", "!ls")).toBe(false);
		expect(shouldWakeLfmForDraft("", "  !git status")).toBe(false);
	});
});

describe("wakeLfmOnCompose", () => {
	beforeEach(() => {
		resetComposeWakeThrottle();
	});

	test("wakes LFM3 with 15-min idle unload when backend=mlx and autoStart=true", () => {
		const calls: number[] = [];
		const ok = wakeLfmOnCompose(
			Settings.isolated({
				"custom.lfm.backend": "mlx",
				"custom.lfm.autoStart": true,
				"custom.lfm.idleMinutes": 15,
			}),
			{
				now: () => 1_000_000,
				starter: async idle => {
					calls.push(idle);
					return true;
				},
			},
		);
		expect(ok).toBe(true);
		expect(calls).toEqual([15]);
	});

	test("throttles repeated wakes within 60s and wakes again after idle timeout", () => {
		const calls: number[] = [];
		const settings = Settings.isolated({
			"custom.lfm.backend": "mlx",
			"custom.lfm.autoStart": true,
			"custom.lfm.idleMinutes": 15,
		});
		const starter = async (idle: number) => {
			calls.push(idle);
			return true;
		};

		expect(wakeLfmOnCompose(settings, { now: () => 1_000_000, starter })).toBe(true);
		expect(wakeLfmOnCompose(settings, { now: () => 1_005_000, starter })).toBe(false);
		expect(wakeLfmOnCompose(settings, { now: () => 1_030_000, starter })).toBe(false);
		// 16 minutes later (after 15-min idle unload)
		expect(wakeLfmOnCompose(settings, { now: () => 1_960_000, starter })).toBe(true);
		expect(calls).toEqual([15, 15]);
	});

	test("does not wake when autoStart=false or backend=ollama", () => {
		const calls: number[] = [];
		const starter = async (idle: number) => {
			calls.push(idle);
			return true;
		};
		expect(
			wakeLfmOnCompose(
				Settings.isolated({ "custom.lfm.backend": "mlx", "custom.lfm.autoStart": false }),
				{ now: () => 1_000_000, starter },
			),
		).toBe(false);
		expect(
			wakeLfmOnCompose(
				Settings.isolated({ "custom.lfm.backend": "ollama", "custom.lfm.autoStart": true }),
				{ now: () => 1_000_000, starter },
			),
		).toBe(false);
		expect(calls).toEqual([]);
	});

	test("swallows async starter rejections without crashing", async () => {
		const ok = wakeLfmOnCompose(
			Settings.isolated({
				"custom.lfm.backend": "mlx",
				"custom.lfm.autoStart": true,
				"custom.lfm.idleMinutes": 15,
			}),
			{
				now: () => 1_000_000,
				starter: async () => {
					throw new Error("wake boom");
				},
			},
		);
		expect(ok).toBe(true);
		await Bun.sleep(10);
	});
});
