import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { startSpeechWatcherBridge } from "../../src/custom/speech-watcher-bridge";
import type { SpeechWatcherSnapshot } from "../../src/tts/vocalizer";

function createFakeVocalizer() {
	let muted = false;
	let paused = false;
	let speed = 1.0;
	let speaking = true;
	let activeChunkIndex = 1;
	const calls: string[] = [];
	const chunks = [
		{ index: 0, text: "First sentence.", voice: "delia", durationMs: 900 },
		{ index: 1, text: "Second sentence.", voice: "easton", durationMs: 1200 },
		{ index: 2, text: "Third sentence.", voice: "easton", durationMs: 1000 },
	];
	const record = { id: 1, timestamp: 1700000000000, role: "answer" as const, speechMode: "assistant", chunks };

	return {
		calls,
		getWatcherSnapshot(): SpeechWatcherSnapshot {
			return {
				speaking,
				paused,
				muted,
				speed,
				voice: "easton",
				speechMode: "assistant",
				utteranceId: record.id,
				role: record.role,
				activeChunkIndex,
				chunks,
				history: [record],
				liveBubbleText: "Second sentence. Third sentence.",
				liveStreaming: true,
			};
		},
		previewVoice(voice: string, role?: string): boolean {
			calls.push(`preview:${voice}:${role ?? "default"}`);
			return voice.length > 0;
		},
		clear(): void {
			calls.push("clear");
			speaking = false;
			activeChunkIndex = -1;
		},
		rewind(steps = 1): boolean {
			calls.push(`rewind:${steps}`);
			activeChunkIndex = Math.max(0, (activeChunkIndex >= 0 ? activeChunkIndex : chunks.length - 1) - steps);
			speaking = true;
			return true;
		},
		replay(options?: { utteranceId?: number; fromIndex?: number }): boolean {
			calls.push(`replay:${options?.utteranceId ?? "latest"}:${options?.fromIndex ?? 0}`);
			activeChunkIndex = options?.fromIndex ?? 0;
			speaking = true;
			return true;
		},
		setMuted(next: boolean): boolean {
			calls.push(`mute:${next}`);
			muted = next;
			if (muted) speaking = false;
			return muted;
		},
		setSpeed(next: number): number {
			calls.push(`speed:${next}`);
			speed = Math.min(1.3, Math.max(0.8, next));
			return speed;
		},
		setPaused(next: boolean): boolean {
			calls.push(`pause:${next}`);
			paused = next;
			speaking = !next;
			return paused;
		},
		seekSeconds(deltaSeconds: number): boolean {
			calls.push(`seek:${deltaSeconds}`);
			activeChunkIndex = deltaSeconds < 0 ? Math.max(0, activeChunkIndex - 1) : Math.min(chunks.length - 1, activeChunkIndex + 1);
			if (!paused) speaking = true;
			return true;
		},
	};
}

describe("startSpeechWatcherBridge", () => {
	test("serves state, enforces token auth, dispatches controls, and cleans up pointer file", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-watcher-bridge-"));
		const pointerPath = path.join(tmpDir, "active.json");
		const fake = createFakeVocalizer();
		let wakeCalls = 0;
		let stopCalls = 0;

		const handle = startSpeechWatcherBridge({
			vocalizer: fake,
			cwd: () => "/tmp/project",
			getSessionId: () => "sess-123",
			pointerPath,
			idleMinutes: () => 15,
			wakeLfm: async () => {
				wakeCalls++;
				return true;
			},
			stopLfm: async () => {
				stopCalls++;
			},
		});

		try {
			const pointer = JSON.parse(fs.readFileSync(pointerPath, "utf8")) as {
				pid: number;
				port: number;
				token: string;
				cwd: string;
				sessionId: string;
			};
			expect(pointer.pid).toBe(process.pid);
			expect(pointer.port).toBe(handle.port);
			expect(pointer.cwd).toBe("/tmp/project");
			expect(pointer.sessionId).toBe("sess-123");

			const baseUrl = `http://127.0.0.1:${handle.port}`;
			const headers = { "content-type": "application/json", "x-omp-token": handle.token };

			const stateRes = await fetch(`${baseUrl}/state`);
			expect(stateRes.status).toBe(200);
			const state = (await stateRes.json()) as Record<string, unknown>;
			expect(state.speaking).toBe(true);
			expect(state.activeChunkIndex).toBe(1);
			expect(state.speechMode).toBe("assistant");

			const unauthRes = await fetch(`${baseUrl}/stop`, { method: "POST" });
			expect(unauthRes.status).toBe(401);

			const stopRes = await fetch(`${baseUrl}/stop`, { method: "POST", headers });
			expect(stopRes.status).toBe(200);
			expect(((await stopRes.json()) as Record<string, unknown>).speaking).toBe(false);

			const replayRes = await fetch(`${baseUrl}/replay`, {
				method: "POST",
				headers,
				body: JSON.stringify({ utteranceId: 1, fromIndex: 2 }),
			});
			expect(replayRes.status).toBe(200);
			expect(((await replayRes.json()) as Record<string, unknown>).activeChunkIndex).toBe(2);

			const rewindRes = await fetch(`${baseUrl}/rewind`, {
				method: "POST",
				headers,
				body: JSON.stringify({ steps: 1 }),
			});
			expect(rewindRes.status).toBe(200);
			expect(((await rewindRes.json()) as Record<string, unknown>).activeChunkIndex).toBe(1);

			const muteRes = await fetch(`${baseUrl}/mute`, {
				method: "POST",
				headers,
				body: JSON.stringify({ muted: true }),
			});
			expect(muteRes.status).toBe(200);
			expect(((await muteRes.json()) as Record<string, unknown>).muted).toBe(true);

			const speedRes = await fetch(`${baseUrl}/speed`, {
				method: "POST",
				headers,
				body: JSON.stringify({ speed: 1.15 }),
			});
			expect(speedRes.status).toBe(200);
			expect(((await speedRes.json()) as Record<string, unknown>).speed).toBe(1.15);

			const wakeRes = await fetch(`${baseUrl}/lfm/wake`, { method: "POST", headers });
			expect(wakeRes.status).toBe(200);
			expect(wakeCalls).toBe(1);

			const lfmStopRes = await fetch(`${baseUrl}/lfm/stop`, { method: "POST", headers });
			expect(lfmStopRes.status).toBe(200);
			expect(stopCalls).toBe(1);

			const previewRes = await fetch(`${baseUrl}/voice-preview`, {
				method: "POST",
				headers,
				body: JSON.stringify({ voice: "hugh", role: "notify" }),
			});
			expect(previewRes.status).toBe(200);
			expect(((await previewRes.json()) as Record<string, unknown>).ok).toBe(true);

			const pauseRes = await fetch(`${baseUrl}/pause`, {
				method: "POST",
				headers,
				body: JSON.stringify({ paused: true }),
			});
			expect(pauseRes.status).toBe(200);
			expect(((await pauseRes.json()) as Record<string, unknown>).paused).toBe(true);

			const seekBackRes = await fetch(`${baseUrl}/seek`, {
				method: "POST",
				headers,
				body: JSON.stringify({ deltaSeconds: -15 }),
			});
			expect(seekBackRes.status).toBe(200);
			expect(((await seekBackRes.json()) as Record<string, unknown>).ok).toBe(true);

			const seekFwdRes = await fetch(`${baseUrl}/seek`, {
				method: "POST",
				headers,
				body: JSON.stringify({ deltaSeconds: 30 }),
			});
			expect(seekFwdRes.status).toBe(200);
			expect(((await seekFwdRes.json()) as Record<string, unknown>).ok).toBe(true);

			expect(state.liveBubbleText).toBe("Second sentence. Third sentence.");
			expect(state.liveStreaming).toBe(true);
			expect(fake.calls).toEqual([
				"clear",
				"replay:1:2",
				"rewind:1",
				"mute:true",
				"speed:1.15",
				"preview:hugh:notify",
				"pause:true",
				"seek:-15",
				"seek:30",
			]);
		} finally {
			handle.stop();
			expect(fs.existsSync(pointerPath)).toBe(false);
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
