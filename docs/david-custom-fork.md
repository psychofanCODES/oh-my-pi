# Custom OMP Fork (`david-custom`) vs. Local `ompl` Launcher

This note is for agents and tools working across multiple machines.

## Code Repository vs. Local Launcher

- **Code repository (cross-device source of truth):** `psychofanCODES/oh-my-pi`, branch **`david-custom`**. Pull and push all custom OMP source code changes here.
- **Local launcher (`ompl`):** `ompl` is **not** this repository. It is a separate local macOS launcher script at `~/.local/bin/ompl` that wraps the installed `omp` binary with machine-local overlays and live NInfer concurrency settings.

## Public-Repo Privacy Boundary

Because `psychofanCODES/oh-my-pi` is a **public** repository, never commit machine-local state here:

- Local launcher scripts (such as `~/.local/bin/ompl`)
- Private or Tailscale IP addresses and host-specific URLs
- Local `~/.omp/agent/` configs, overlays, databases, or credentials
- Local voiceprints, audio files, or private prompts (see the privacy guard entries in `.gitignore`)

## What Lives on `david-custom`

- **`apps/omp-menubar/`** — Native macOS 14+ menu-bar speech watcher app (`OMPWatcherMenuBar`). Reads an optional remote GPU health endpoint from the `OMP_REMOTE_GPU_HEALTH_URL` environment variable or, when unset, from the `ninfer:` `baseUrl:` entry in `~/.omp/agent/models.yml`.
- **`packages/coding-agent/src/custom/`** — Custom modules layered onto OMP:
  - MLX LFM3 daemon client/module with interactive startup pre-warm and prompt-compose wake
  - Thinking block transforms (`[Original | Summary | Paraphrase]`) with caching and fallback
  - Phonetic non-coder speech prompt, manual TTS pauses, and speech watcher bridge
  - Dynamic 1-vs-2 voice routing and drop-in custom voices
  - `@a:` subagent mentions, custom settings tab, and fork update guard
- **`packages/coding-agent/test/custom/`** — Focused tests covering the custom modules above.
