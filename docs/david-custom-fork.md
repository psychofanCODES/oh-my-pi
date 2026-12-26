# Custom OMP Fork (`david-custom`) vs. Local `ompl` Launcher

This note is for agents and tools working across multiple machines.

## Code Repository vs. Local Launcher

- **Code repository (cross-device source of truth):** `psychofanCODES/oh-my-pi`, branch **`david-custom`**. Pull and push all custom OMP source code changes here.
- **Local launcher (`ompl`):** `ompl` is **not** this repository. It is a separate local macOS launcher script at `~/.local/bin/ompl` (`omp-local`) that launches `omp-dave` with machine-local overlays, coordinator/project-manager modes, and graceful fallback when a remote GPU server is offline.

## Public-Repo Privacy Boundary

Because `psychofanCODES/oh-my-pi` is a **public** repository, never commit machine-local state here:

- Local launcher scripts (such as `~/.local/bin/ompl`)
- Private or Tailscale IP addresses and host-specific URLs
- Local `~/.omp/agent/` configs, overlays, databases, or credentials
- Local voiceprints, audio files, or private prompts (see the privacy guard entries in `.gitignore`)

## What Lives on `david-custom`

- **`apps/omp-menubar/`** — Native macOS 14+ menu-bar speech watcher (`OMPWatcherMenuBar`):
  - Fixed-width Pi icon showing curved `)))` waves **only** when speaking (sky blue), pulsing indigo/periwinkle blue (no waves) while LFM3 paraphrases thinking, and green/amber/red/gray otherwise.
  - 70% opacity always-on-top floating bubble displaying the last 2 live sentences across tabs.
  - In-popover 1-vs-2 speaker switch, voice dropdowns, instant Preview, Thinking Paraphrase ON/OFF toggle, Live Bubble ON/OFF toggle, and 1-click Agent Switcher (`Coordinator` / `Project Mgr` / `Direct Vibe`).
  - Reads optional remote GPU health endpoint from `OMP_REMOTE_GPU_HEALTH_URL` or `~/.omp/agent/models.yml`.
- **`packages/coding-agent/src/custom/`** — Isolated custom modules (tiny upstream diff for smooth rebases):
  - `lfm-priority.ts` — ensures spoken replies always preempt thinking summaries/paraphrases.
  - `thinking-ui.ts` — hardened mouse-collapsible thinking header, forgiving hit zones, and conditional `[Original] [Summary] [Paraphrase]` pills.
  - `thinking-transform.ts` — cached LFM3 thinking transformer with priority yield and OFF toggle.
  - `speech-rewrite-noncoder.md` — phonetic non-coder narration prompt with bounded 2B-safe `<recent_context>` rules.
  - `speech-watcher-bridge.ts` — authenticated loopback bridge exposing `/state`, `/voice-config`, `/voice-preview`, and live 2-sentence captions.
  - `lfm-daemon-client.ts` / `lfm-daemon-module.ts`, `voice-router.ts`, `custom-voices.ts`, `subagent-mentions.ts`, `settings.ts`.
- **`scripts/david-fork-update.sh`** — Cross-platform upstream rebase/test/build helper (`darwin-arm64` on Mac, `linux-x64` / `linux-arm64` on Linux servers like Clamshell). Creates a timestamped local safety branch before rebasing, supports `--dry-run`, `--skip-build`, and `--push`.
- **`packages/coding-agent/test/custom/`** — Focused unit and rendering tests for custom modules.
