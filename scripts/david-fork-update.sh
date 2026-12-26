#!/usr/bin/env bash
set -euo pipefail

# Cross-platform safe upstream rebase & rebuild helper for the `david-custom` fork.
# Supports macOS arm64 (`darwin-arm64`) and Linux x64 (`linux-x64`).
#
# Usage:
#   scripts/david-fork-update.sh [--dry-run] [--push] [--skip-build]

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${OMP_FORK_BRANCH:-david-custom}"
DEST="${OMP_DAVE_BIN:-$HOME/.local/bin/omp-dave}"
PREV="${DEST}.prev"

DRY_RUN=0
DO_PUSH=0
SKIP_BUILD=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --push) DO_PUSH=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --help|-h)
      echo "Usage: $(basename "$0") [--dry-run] [--push] [--skip-build]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)
    TARGET="darwin-arm64"
    NATIVE_FILE="pi_natives.darwin-arm64.node"
    ;;
  Linux-x86_64)
    TARGET="linux-x64"
    NATIVE_FILE="pi_natives.linux-x64.node"
    ;;
  Linux-aarch64|Linux-arm64)
    TARGET="linux-arm64"
    NATIVE_FILE="pi_natives.linux-arm64.node"
    ;;
  *)
    echo "ERROR: Unsupported platform $(uname -s)-$(uname -m)" >&2
    exit 1
    ;;
esac

export PATH="/opt/homebrew/bin:$HOME/.local/bin:$HOME/.bun/bin:$PATH"
cd "$REPO"

echo "==> Target: $TARGET | Repo: $REPO | Branch: $BRANCH"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "ERROR: Working tree is dirty. Commit or stash changes first." >&2
  exit 1
fi

current_branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$current_branch" != "$BRANCH" ]]; then
  echo "ERROR: Expected branch '$BRANCH', currently on '$current_branch'." >&2
  exit 1
fi

echo "==> Fetching upstream..."
git fetch upstream
ahead_behind="$(git rev-list --left-right --count upstream/main...HEAD)"
echo "    upstream/main vs HEAD: $ahead_behind (behind ahead)"

if [[ $DRY_RUN -eq 1 ]]; then
  echo "==> Dry run complete. No rebase, build, or push performed."
  exit 0
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_BRANCH="backup/${BRANCH}-${STAMP}"
git branch "$BACKUP_BRANCH" HEAD
echo "==> Created local safety branch: $BACKUP_BRANCH"

echo "==> Rebasing $BRANCH onto upstream/main..."
if ! git rebase upstream/main; then
  echo "" >&2
  echo "CONFLICT: Rebase paused cleanly. Resolve conflicts, then run:" >&2
  echo "  git rebase --continue" >&2
  echo "Or abort safely with:" >&2
  echo "  git rebase --abort" >&2
  echo "Safety backup branch: $BACKUP_BRANCH" >&2
  exit 2
fi

echo "==> Installing dependencies..."
bun install --frozen-lockfile || bun install

version="$(bun -e 'console.log(require("./packages/natives/package.json").version)')"
native_target="$REPO/packages/natives/native/$NATIVE_FILE"
cached_native="$(find "$HOME/.omp/natives/$version" -name "$NATIVE_FILE" 2>/dev/null | head -n 1 || true)"
if [[ -n "$cached_native" ]]; then
  echo "==> Copying matching native addon v$version from cache..."
  mkdir -p "$(dirname "$native_target")"
  cp "$cached_native" "$native_target"
elif [[ ! -f "$native_target" ]]; then
  echo "WARNING: No matching $NATIVE_FILE found for v$version. Build may require Rust." >&2
fi

echo "==> Running custom tests and typecheck..."
bun test packages/coding-agent/test/custom/ packages/coding-agent/test/tts/ packages/coding-agent/test/modes/components/settings-layout.test.ts packages/coding-agent/test/autocomplete/unified-mentions.test.ts
bun --cwd=packages/coding-agent run check:types

if [[ $SKIP_BUILD -eq 0 ]]; then
  echo "==> Building $TARGET binary..."
  bun scripts/ci-release-build-binaries.ts --targets "$TARGET"
  mkdir -p "$(dirname "$DEST")"
  if [[ -f "$DEST" ]]; then
    echo "==> Backing up previous binary to $PREV..."
    cp "$DEST" "$PREV"
  fi
  cp "$REPO/packages/coding-agent/binaries/omp-${TARGET}" "$DEST"
  chmod +x "$DEST"
  echo "==> Installed $DEST ($("$DEST" --version))"
  echo "    Rollback available at: $PREV"
fi

if [[ $DO_PUSH -eq 1 ]]; then
  echo "==> Pushing rebased $BRANCH to origin (--force-with-lease)..."
  git push --force-with-lease origin "$BRANCH"
fi

echo "==> Done!"
