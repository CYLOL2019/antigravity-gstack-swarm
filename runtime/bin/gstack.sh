#!/usr/bin/env bash
# POSIX `gstack` launcher: macOS / Linux, and Git Bash on Windows (Claude Code's Bash tool, otto's ssh device-bash).
exec node "${GSTACK_ROOT:-$HOME/.gemini/gstack}/bin/gstack-dispatch.mjs" "$@"
