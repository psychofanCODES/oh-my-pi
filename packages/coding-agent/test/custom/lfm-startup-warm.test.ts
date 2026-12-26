import { describe, expect, test } from "bun:test";
import { Settings } from "../../src/config/settings";
import { warmLfmOnStartup } from "../../src/custom/lfm-daemon-client";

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
