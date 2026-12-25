/**
 * `lfm-mlx` daemon module: manages a single shared `mlx_vlm.server` process
 * serving `LiquidAI/LFM3-VL-2B-MLX-4bit` on localhost for all OMP sessions.
 *
 * Uses the daemon's `ManagedChild` lifecycle so the server starts on demand,
 * shares one warm RAM footprint across tabs, detects macOS Low Power Mode,
 * and stops automatically after the configured idle window.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { logger } from "@oh-my-pi/pi-utils";
import type { DaemonModule, ManagedChild, ModuleContext } from "../daemon/module";

export const LFM_MLX_KIND = "lfm-mlx";
export const LFM_MLX_VERSION = 1;
export const DEFAULT_LFM_MLX_HOST = "127.0.0.1";
export const DEFAULT_LFM_MLX_PORT = 18113;
export const DEFAULT_LFM_MLX_MODEL = "LiquidAI/LFM3-VL-2B-MLX-4bit";
const DEFAULT_IDLE_MINUTES = 15;
const HEALTH_POLL_MS = 250;
const HEALTH_WAIT_TIMEOUT_MS = 45_000;

export interface LfmDaemonStatus {
	readonly running: boolean;
	readonly healthy: boolean;
	readonly pid?: number;
	readonly host: string;
	readonly port: number;
	readonly model: string;
	readonly uptimeMs?: number;
	readonly idleMinutes: number;
	readonly lowPowerMode: boolean | null;
	readonly lastError?: string;
}

interface StartParams {
	host?: string;
	port?: number;
	model?: string;
	venvDir?: string;
	idleMinutes?: number;
}

function defaultPort(): number {
	const raw = Number(process.env.OMP_LFM_MLX_PORT);
	return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : DEFAULT_LFM_MLX_PORT;
}

let activeChild: ManagedChild | undefined;
let activeStartedAt: number | undefined;
let activeHost = DEFAULT_LFM_MLX_HOST;
let activePort = defaultPort();
let activeModel = DEFAULT_LFM_MLX_MODEL;
let activeIdleMinutes = DEFAULT_IDLE_MINUTES;
let lastError: string | undefined;
let idleTimer: NodeJS.Timeout | undefined;
let lifecycleGen = 0;
let lastTouchAt = Date.now();
let disposed = false;
let opChain: Promise<unknown> = Promise.resolve();

function serializeLifecycle<T>(fn: () => Promise<T>): Promise<T> {
	const next = opChain.then(fn, fn);
	opChain = next.then(
		() => undefined,
		() => undefined,
	);
	return next;
}

function defaultVenvDir(): string {
	return process.env.OMP_LFM_MLX_VENV?.trim() || path.join(os.homedir(), ".omp", "mlx-lfm3-venv");
}

function resolveStartParams(raw: unknown): Required<Pick<StartParams, "host" | "port" | "model" | "venvDir" | "idleMinutes">> {
	const input = (raw && typeof raw === "object" ? raw : {}) as StartParams;
	const port =
		typeof input.port === "number" && Number.isInteger(input.port) && input.port > 0 && input.port < 65536
			? input.port
			: defaultPort();
	const idleMinutes =
		typeof input.idleMinutes === "number" && input.idleMinutes >= 1 && input.idleMinutes <= 240
			? input.idleMinutes
			: DEFAULT_IDLE_MINUTES;
	return {
		host: typeof input.host === "string" && input.host.trim() ? input.host.trim() : DEFAULT_LFM_MLX_HOST,
		port,
		model:
			typeof input.model === "string" && input.model.trim()
				? input.model.trim()
				: process.env.OMP_LFM_MLX_MODEL?.trim() || DEFAULT_LFM_MLX_MODEL,
		venvDir: typeof input.venvDir === "string" && input.venvDir.trim() ? input.venvDir.trim() : defaultVenvDir(),
		idleMinutes,
	};
}

function resetIdleTimer(): void {
	lastTouchAt = Date.now();
	if (idleTimer) {
		clearTimeout(idleTimer);
		idleTimer = undefined;
	}
	if (!activeChild || disposed) return;
	idleTimer = setTimeout(() => {
		idleTimer = undefined;
		void serializeLifecycle(async () => {
			if (!activeChild || disposed) return;
			if (Date.now() - lastTouchAt < activeIdleMinutes * 60_000) {
				resetIdleTimer();
				return;
			}
			logger.debug("lfm-mlx: stopping server after idle timeout", { idleMinutes: activeIdleMinutes });
			await stopServer("idle timeout");
		});
	}, activeIdleMinutes * 60_000);
	idleTimer.unref?.();
}

async function checkLowPowerMode(): Promise<boolean | null> {
	if (process.platform !== "darwin") return null;
	try {
		const proc = Bun.spawn(["pmset", "-g"], { stdout: "pipe", stderr: "ignore" });
		const text = await new Response(proc.stdout).text();
		await proc.exited;
		const match = /lowpowermode\s+([01])/i.exec(text);
		return match ? match[1] === "1" : null;
	} catch {
		return null;
	}
}

async function probeHealth(host: string, port: number, timeoutMs = 800): Promise<boolean> {
	try {
		const response = await fetch(`http://${host}:${port}/health`, {
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok) return false;
		// mlx_vlm.server returns HTTP 200 immediately while preloading weights with model_ready: false.
		const body = (await response.json().catch(() => null)) as { model_ready?: boolean } | null;
		if (body && typeof body.model_ready === "boolean") {
			return body.model_ready;
		}
		return true;
	} catch {
		return false;
	}
}

async function waitForHealth(host: string, port: number, child: ManagedChild): Promise<boolean> {
	const deadline = Date.now() + HEALTH_WAIT_TIMEOUT_MS;
	let exited = false;
	void child.exited.then(() => {
		exited = true;
	});
	while (Date.now() < deadline) {
		if (disposed || exited || activeChild !== child) return false;
		if (await probeHealth(host, port, 1000)) return true;
		await Bun.sleep(HEALTH_POLL_MS);
	}
	return false;
}

async function buildStatus(): Promise<LfmDaemonStatus> {
	const running = activeChild !== undefined;
	const healthy = running ? await probeHealth(activeHost, activePort, 600) : await probeHealth(activeHost, activePort, 400);
	const lowPowerMode = await checkLowPowerMode();
	return {
		running: running || healthy,
		healthy,
		pid: activeChild?.pid,
		host: activeHost,
		port: activePort,
		model: activeModel,
		uptimeMs: running && activeStartedAt !== undefined ? Math.max(0, Date.now() - activeStartedAt) : undefined,
		idleMinutes: activeIdleMinutes,
		lowPowerMode,
		lastError,
	};
}

async function stopServer(reason: string): Promise<LfmDaemonStatus> {
	lifecycleGen += 1;
	if (idleTimer) {
		clearTimeout(idleTimer);
		idleTimer = undefined;
	}
	const child = activeChild;
	activeChild = undefined;
	activeStartedAt = undefined;
	if (child) {
		logger.debug("lfm-mlx: stopping server", { pid: child.pid, reason });
		try {
			child.kill("SIGTERM");
			const stopped = await Promise.race([child.exited.then(() => true), Bun.sleep(2500).then(() => false)]);
			if (!stopped) {
				child.kill("SIGKILL");
				await Promise.race([child.exited.then(() => true), Bun.sleep(500).then(() => false)]);
			}
		} catch {
			// Child already gone.
		}
	}
	return await buildStatus();
}

async function startServer(context: ModuleContext, rawParams: unknown): Promise<LfmDaemonStatus> {
	if (disposed) return await buildStatus();
	const myGen = ++lifecycleGen;
	let expectedGen = myGen;
	const params = resolveStartParams(rawParams);
	activeIdleMinutes = params.idleMinutes;

	const sameTarget = activeHost === params.host && activePort === params.port && activeModel === params.model;
	if (activeChild && sameTarget && (await probeHealth(activeHost, activePort, 600))) {
		resetIdleTimer();
		return await buildStatus();
	}
	if (disposed || lifecycleGen !== expectedGen) return await buildStatus();

	const pythonPath = path.join(params.venvDir, "bin", "python");
	if (!fs.existsSync(pythonPath)) {
		lastError = `MLX venv python not found at ${pythonPath}`;
		return await buildStatus();
	}

	lastError = undefined;
	if (activeChild) {
		await stopServer("restarting");
		expectedGen = lifecycleGen;
		if (disposed) return await buildStatus();
	}
	activeHost = params.host;
	activePort = params.port;
	activeModel = params.model;
	activeIdleMinutes = params.idleMinutes;

	// Reuse an already-healthy external server on the same host/port if present.
	if (await probeHealth(activeHost, activePort, 500)) {
		return await buildStatus();
	}
	if (disposed || lifecycleGen !== expectedGen) return await buildStatus();

	const env: Record<string, string> = {
		HOME: os.homedir(),
		PATH: process.env.PATH ?? "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
		HF_HUB_OFFLINE: "0",
		PYTHONUNBUFFERED: "1",
	};
	if (process.env.HF_HOME) env.HF_HOME = process.env.HF_HOME;

	const child = context.spawn({
		application: pythonPath,
		args: [
			"-m",
			"mlx_vlm.server",
			"--host",
			activeHost,
			"--port",
			String(activePort),
			"--model",
			activeModel,
			"--max-num-seqs",
			"1",
			"--log-level",
			"WARNING",
		],
		env,
		cwd: os.homedir(),
	});

	let stderrTail = "";
	const decoder = new TextDecoder();
	child.onStdout(() => {
		// Discard routine stdout so the pipe never fills.
	});
	child.onStderr(chunk => {
		stderrTail = (stderrTail + decoder.decode(chunk, { stream: true })).slice(-2000);
	});

	activeChild = child;
	activeStartedAt = Date.now();
	void child.exited.then(exit => {
		if (activeChild === child) {
			activeChild = undefined;
			activeStartedAt = undefined;
			if (idleTimer) {
				clearTimeout(idleTimer);
				idleTimer = undefined;
			}
			if (exit.exitCode && exit.exitCode !== 0) {
				lastError = `mlx_vlm.server exited ${exit.exitCode}${stderrTail.trim() ? `: ${stderrTail.trim().slice(-240)}` : ""}`;
			}
		}
	});

	resetIdleTimer();
	const healthy = await waitForHealth(activeHost, activePort, child);
	if (!healthy && !lastError) {
		lastError = `mlx_vlm.server did not pass /health on ${activeHost}:${activePort} within ${HEALTH_WAIT_TIMEOUT_MS / 1000}s`;
	}
	return await buildStatus();
}

function noUnits(): never {
	throw new Error("lfm-mlx serves daemon calls only");
}

export const lfmDaemonModule: DaemonModule = {
	kind: LFM_MLX_KIND,
	version: LFM_MLX_VERSION,
	policy: noUnits,
	open: noUnits,
	async call(context, method, params) {
		switch (method) {
			case "status":
				if (activeChild) resetIdleTimer();
				return await buildStatus();
			case "start":
				return await serializeLifecycle(() => startServer(context, params));
			case "stop":
				return await serializeLifecycle(() => stopServer("manual stop"));
			case "restart":
				return await serializeLifecycle(async () => {
					await stopServer("manual restart");
					return await startServer(context, params);
				});
			case "touch":
				resetIdleTimer();
				return { ok: true };
			default:
				throw new Error(`unknown lfm-mlx method: ${method}`);
		}
	},
	init() {
		disposed = false;
	},
	async dispose() {
		disposed = true;
		lifecycleGen += 1;
		await serializeLifecycle(() => stopServer("daemon shutdown"));
	},
};
