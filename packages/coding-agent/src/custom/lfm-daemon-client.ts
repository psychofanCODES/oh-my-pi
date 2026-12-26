/**
 * Client helper for the managed `lfm-mlx` daemon module and optional Ollama
 * Desktop reachability check. Powers `/settings -> Custom` watcher controls
 * and fast fail-open auto-start inside local speech rewriting.
 */
import type { Settings } from "../config/settings";
import type { SubmenuOption } from "../config/settings-defs";
import { daemonClient } from "../daemon/client";
import {
	DEFAULT_LFM_MLX_HOST,
	DEFAULT_LFM_MLX_PORT,
	LFM_MLX_KIND,
	LFM_MLX_VERSION,
	type LfmDaemonStatus,
} from "./lfm-daemon-module";
import { cfgCustomLfmAutoStart, cfgCustomLfmBackend, cfgCustomLfmIdleMinutes, safeGetCustom } from "./settings";

const OLLAMA_URL = "http://127.0.0.1:11434/api/tags";
const CIRCUIT_COOLDOWN_MS = 30_000;

export interface LfmCombinedStatus {
	readonly mlx: LfmDaemonStatus;
	readonly ollamaReachable: boolean;
}

const offlineUntil = new Map<string, number>();

export function isLocalBackendInCooldown(providerKey: string): boolean {
	return (offlineUntil.get(providerKey) ?? 0) > Date.now();
}

export function markLocalBackendFailure(providerKey: string): void {
	offlineUntil.set(providerKey, Date.now() + CIRCUIT_COOLDOWN_MS);
}

export function clearLocalBackendFailure(providerKey: string): void {
	offlineUntil.delete(providerKey);
}

async function probeUrl(url: string, timeoutMs = 450): Promise<boolean> {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		if (!res.ok) return false;
		if (url.endsWith("/health")) {
			const body = (await res.json().catch(() => null)) as { model_ready?: boolean } | null;
			if (body && typeof body.model_ready === "boolean") return body.model_ready;
		}
		return true;
	} catch {
		return false;
	}
}

async function callDaemon(method: "status" | "start" | "stop" | "restart" | "touch", params?: Record<string, unknown>): Promise<LfmDaemonStatus | null> {
	try {
		const daemon = await daemonClient();
		if (daemon.welcome.caps[LFM_MLX_KIND] !== LFM_MLX_VERSION) return null;
		return (await daemon.call(LFM_MLX_KIND, method, params ?? {})) as LfmDaemonStatus;
	} catch {
		return null;
	}
}

function resolveMlxPort(): number {
	const raw = Number(process.env.OMP_LFM_MLX_PORT);
	return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : DEFAULT_LFM_MLX_PORT;
}

function fallbackMlxStatus(healthy: boolean): LfmDaemonStatus {
	return {
		running: healthy,
		healthy,
		host: DEFAULT_LFM_MLX_HOST,
		port: resolveMlxPort(),
		model: "LiquidAI/LFM3-VL-2B-MLX-4bit",
		idleMinutes: 15,
		lowPowerMode: null,
	};
}

export async function getLfmStatus(): Promise<LfmCombinedStatus> {
	const port = resolveMlxPort();
	const [mlx, ollamaReachable] = await Promise.all([
		callDaemon("status").then(
			async status => status ?? fallbackMlxStatus(await probeUrl(`http://${DEFAULT_LFM_MLX_HOST}:${port}/health`)),
		),
		probeUrl(OLLAMA_URL),
	]);
	return { mlx, ollamaReachable };
}

export async function startLfmDaemon(idleMinutes = 15): Promise<LfmDaemonStatus> {
	const status = (await callDaemon("start", { idleMinutes, port: resolveMlxPort() })) ?? fallbackMlxStatus(false);
	if (status.healthy) clearLocalBackendFailure("local-mlx");
	return status;
}

export async function stopLfmDaemon(): Promise<LfmDaemonStatus> {
	return (await callDaemon("stop")) ?? fallbackMlxStatus(false);
}

export async function restartLfmDaemon(idleMinutes = 15): Promise<LfmDaemonStatus> {
	const status = (await callDaemon("restart", { idleMinutes, port: resolveMlxPort() })) ?? fallbackMlxStatus(false);
	if (status.healthy) clearLocalBackendFailure("local-mlx");
	return status;
}

let inflightWarm: Promise<boolean> | undefined;

export async function ensureLfmRunning(idleMinutes = 15, signal?: AbortSignal): Promise<boolean> {
	if (signal?.aborted || isLocalBackendInCooldown("local-mlx")) return false;
	const port = resolveMlxPort();
	const alreadyUp = await probeUrl(`http://${DEFAULT_LFM_MLX_HOST}:${port}/health`, 350);
	if (alreadyUp) {
		void callDaemon("touch");
		clearLocalBackendFailure("local-mlx");
		return true;
	}
	if (signal?.aborted) return false;
	// Fire startup in the background (singleflight) without holding speech slots hostage for up to 45s.
	const warm = (inflightWarm ??= startLfmDaemon(idleMinutes)
		.then(st => {
			if (st.healthy) clearLocalBackendFailure("local-mlx");
			else markLocalBackendFailure("local-mlx");
			return st.healthy;
		})
		.finally(() => {
			inflightWarm = undefined;
		}));
	const raceTimeout = Bun.sleep(1500).then(() => false);
	let onAbort: (() => void) | undefined;
	const abortRace = signal
		? new Promise<boolean>(resolve => {
				if (signal.aborted) {
					resolve(false);
					return;
				}
				onAbort = () => resolve(false);
				signal.addEventListener("abort", onAbort, { once: true });
			})
		: new Promise<boolean>(() => {});
	try {
		return await Promise.race([warm, raceTimeout, abortRace]);
	} finally {
		if (signal && onAbort) signal.removeEventListener("abort", onAbort);
	}
}

export const COMPOSE_WAKE_THROTTLE_MS = 60_000;
let lastComposeWakeAt = 0;

export function resetComposeWakeThrottle(): void {
	lastComposeWakeAt = 0;
}

export function shouldWakeLfmForDraft(previousDraft: string | undefined, nextDraft: string): boolean {
	if ((previousDraft ?? "").trim() !== "") return false;
	const trimmed = nextDraft.trim();
	if (trimmed === "") return false;
	if (trimmed.startsWith("!")) return false;
	return true;
}

export function wakeLfmOnCompose(
	settings: Settings,
	options?: {
		starter?: (idleMinutes: number) => Promise<boolean>;
		now?: () => number;
		throttleMs?: number;
	},
): boolean {
	const backend = safeGetCustom(() => cfgCustomLfmBackend.get(settings), "mlx");
	if (backend !== "mlx") return false;
	const autoStart = safeGetCustom(() => cfgCustomLfmAutoStart.get(settings), true);
	if (!autoStart) return false;
	const nowMs = (options?.now ?? Date.now)();
	const throttleMs = options?.throttleMs ?? COMPOSE_WAKE_THROTTLE_MS;
	if (lastComposeWakeAt > 0 && nowMs - lastComposeWakeAt < throttleMs) return false;
	lastComposeWakeAt = nowMs;
	const idleMinutes = safeGetCustom(() => cfgCustomLfmIdleMinutes.get(settings), 15);
	const starter = options?.starter ?? ensureLfmRunning;
	void starter(idleMinutes).catch(() => {});
	return true;
}

export function warmLfmOnStartup(
	settings: Settings,
	starter: (idleMinutes: number) => Promise<boolean> = ensureLfmRunning,
): boolean {
	const backend = safeGetCustom(() => cfgCustomLfmBackend.get(settings), "mlx");
	if (backend !== "mlx") return false;
	const autoStart = safeGetCustom(() => cfgCustomLfmAutoStart.get(settings), true);
	if (!autoStart) return false;
	const idleMinutes = safeGetCustom(() => cfgCustomLfmIdleMinutes.get(settings), 15);
	void starter(idleMinutes).catch(() => {});
	return true;
}

export function formatMlxStatusLine(status: LfmCombinedStatus): string {
	const mlxText = status.mlx.healthy
		? `MLX ON${status.mlx.pid ? ` (PID ${status.mlx.pid})` : ""} :${status.mlx.port}`
		: status.mlx.running
			? `MLX starting :${status.mlx.port}`
			: `MLX OFF${status.mlx.lastError ? ` (${status.mlx.lastError.slice(0, 60)})` : ""}`;
	const powerText = status.mlx.lowPowerMode ? " · Low Power" : "";
	const ollamaText = status.ollamaReachable ? " · Ollama ON" : " · Ollama off";
	return `${mlxText}${powerText}${ollamaText}`;
}

export function buildDaemonActionOptions(status?: LfmCombinedStatus): SubmenuOption[] {
	const summary = status ? formatMlxStatusLine(status) : "Check status on select";
	return [
		{ value: "status", label: `Status: ${summary}`, description: "Refresh live MLX server and Ollama status." },
		{ value: "start", label: "Start MLX Server", description: "Launch managed mlx_vlm.server (LFM3-VL-2B-MLX-4bit)." },
		{ value: "stop", label: "Stop MLX Server", description: "Stop managed mlx_vlm.server and free Mac RAM." },
		{ value: "restart", label: "Restart MLX Server", description: "Stop and freshly start managed mlx_vlm.server." },
	];
}
