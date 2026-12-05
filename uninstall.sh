#!/usr/bin/env bash
set -euo pipefail
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# Claude Code side first (it only removes what gstack-swarm installed: marked skills, listed agents, its plugin).
if command -v node >/dev/null 2>&1; then
  node "$REPO_ROOT/scripts/install-claude.mjs" --uninstall || true
  node "$REPO_ROOT/scripts/install-otto-hooks.mjs" --uninstall || true
fi
rm -rf "$HOME/.gemini/config/plugins/gstack-swarm" "$HOME/.gemini/gstack" "$HOME/.local/bin/gstack"
echo "Uninstalled Antigravity GStack Swarm cleanly (Antigravity + Claude Code)."
