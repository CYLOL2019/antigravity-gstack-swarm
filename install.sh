#!/usr/bin/env bash
# One-command macOS & Linux installer for Antigravity GStack Swarm (Full Runtime Edition) — Antigravity and/or Claude Code.
# Both hosts share one gstack runtime (~/.gemini/gstack), pinned to runtime/GSTACK_VERSION.
#
#   bash ./install.sh [--target agy|claude|both|server] [--gstack-ref <tag>|latest] [--skip-runtime]
#   (env: TARGET, GSTACK_REF, SKIP_RUNTIME=1, SKIP_BROWSER_DOWNLOAD=1 work too)
#   --target server = the otto / CC Desk Tunnel server: a source-only runtime (no build, no browser) so gstack
#   skills load there, the gstack-<name> skills and gstack-<role> agents for every session, and the otto hooks
#   (scripts/install-otto-hooks.mjs): roles must run device commands through `gstack swarm-run`, the device sandbox.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
GSTACK_REPO_URL="${GSTACK_REPO_URL:-https://github.com/garrytan/gstack.git}"
GSTACK_DEST="${GSTACK_ROOT:-$HOME/.gemini/gstack}"
PLUGIN_DEST="$HOME/.gemini/config/plugins/gstack-swarm"
TARGET="${TARGET:-both}"
GSTACK_REF="${GSTACK_REF:-}"
SKIP_RUNTIME="${SKIP_RUNTIME:-0}"

while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --target=*) TARGET="${1#--target=}"; shift ;;
    --gstack-ref) GSTACK_REF="$2"; shift 2 ;;
    --gstack-ref=*) GSTACK_REF="${1#--gstack-ref=}"; shift ;;
    --skip-runtime) SKIP_RUNTIME=1; shift ;;
    --skip-browser-download) SKIP_BROWSER_DOWNLOAD=1; shift ;;
    -h|--help) sed -n 2,10p "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
case "$TARGET" in agy|claude|both|server) ;; *) echo "--target must be agy, claude, both or server (got $TARGET)" >&2; exit 2 ;; esac
DO_AGY=0; DO_CLAUDE=0; DO_SERVER=0
case "$TARGET" in agy) DO_AGY=1 ;; claude) DO_CLAUDE=1 ;; both) DO_AGY=1; DO_CLAUDE=1 ;; server) DO_SERVER=1 ;; esac
if [ -z "$GSTACK_REF" ]; then
  if [ -f "$REPO_ROOT/runtime/GSTACK_VERSION" ]; then GSTACK_REF="$(tr -d ' \r\n' < "$REPO_ROOT/runtime/GSTACK_VERSION")"; else GSTACK_REF=latest; fi
fi

echo "==> [1/7] Checking prerequisites (Node.js >= 20, git, jq, Bun)... target=$TARGET gstack=$GSTACK_REF"
command -v node >/dev/null 2>&1 || { echo "Error: Node.js (>= 20) is required." >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "Error: git is required." >&2; exit 1; }

if [ "$DO_SERVER" = 1 ]; then
  : # source-only runtime: no Bun needed
elif ! command -v bun >/dev/null 2>&1; then
  echo "    Installing Bun..."
  curl -fsSL https://bun.sh/install | bash
  export PATH="$HOME/.bun/bin:$PATH"
fi

if [ "$SKIP_RUNTIME" = "1" ]; then
  echo "==> [2/7] --skip-runtime: reusing $GSTACK_DEST as it is."
  [ -f "$GSTACK_DEST/SKILL.md" ] || { echo "Error: --skip-runtime given but no gstack runtime at $GSTACK_DEST" >&2; exit 1; }
else
  echo "==> [2/7] Cloning or updating garrytan/gstack ($GSTACK_REF) in $GSTACK_DEST..."
  mkdir -p "$(dirname "$GSTACK_DEST")"
  if [ -d "$GSTACK_DEST/.git" ]; then
    # Reset installer-managed tracked files so upstream edits never block the update.
    git -C "$GSTACK_DEST" checkout -- hosts/agy.ts lib/diagram-render/dist 2>/dev/null || true
    if [ "$GSTACK_REF" = latest ]; then
      git -C "$GSTACK_DEST" checkout -q main 2>/dev/null || true
      git -C "$GSTACK_DEST" pull --ff-only
    else
      want="$(git -C "$GSTACK_DEST" rev-parse -q --verify "${GSTACK_REF}^{commit}" 2>/dev/null || true)"
      if [ -z "$want" ] || [ "$want" != "$(git -C "$GSTACK_DEST" rev-parse HEAD)" ]; then
        if git -C "$GSTACK_DEST" fetch --depth 1 origin "refs/tags/${GSTACK_REF}:refs/tags/${GSTACK_REF}" 2>/dev/null; then
          git -C "$GSTACK_DEST" checkout -q --detach "$GSTACK_REF"
        else
          git -C "$GSTACK_DEST" fetch --depth 1 origin "$GSTACK_REF"
          git -C "$GSTACK_DEST" checkout -q --detach FETCH_HEAD
        fi
      else
        echo "    already at $GSTACK_REF"
      fi
    fi
  else
    rm -rf "$GSTACK_DEST"
    if [ "$GSTACK_REF" = latest ]; then git clone --depth 1 "$GSTACK_REPO_URL" "$GSTACK_DEST"
    else git clone --depth 1 --branch "$GSTACK_REF" "$GSTACK_REPO_URL" "$GSTACK_DEST"; fi
  fi

  # Clean up retired /cso native helper leftovers removed in upstream gstack 1.104.0.0.
  rm -rf "$GSTACK_DEST"/bin/gstack-cso-launcher "$GSTACK_DEST"/bin/gstack-cso-launcher.exe \
    "$GSTACK_DEST"/bin/gstack-cso-core "$GSTACK_DEST"/bin/gstack-cso-core.exe \
    "$GSTACK_DEST"/bin/gstack-cso-watchdog "$GSTACK_DEST"/bin/gstack-cso-watchdog.exe \
    "$GSTACK_DEST"/bin/.gstack-cso-generation "$GSTACK_DEST"/bin/.gstack-cso-generation.lock \
    "$GSTACK_DEST"/bin/.gstack-cso-build-result "$GSTACK_DEST"/bin/.gstack-cso-build.log \
    "$GSTACK_DEST"/bin/.gstack-cso-build.lock "$GSTACK_DEST"/bin/.gstack-cso-evaluation \
    "$GSTACK_DEST"/bin/.gstack-cso-stage.* \
    "$GSTACK_DEST"/lib/cso/images/gstack-cso-verifier "$GSTACK_DEST"/lib/cso/images/gstack-cso-preparation 2>/dev/null || true
  rmdir "$GSTACK_DEST/lib/cso/images" "$GSTACK_DEST/lib/cso" 2>/dev/null || true
fi

echo "==> [3/7] Injecting Antigravity Full-Tier Host & Zero-Trust Swarm Lock Engine..."
cp -f "$REPO_ROOT/runtime/hosts/agy.ts" "$GSTACK_DEST/hosts/agy.ts"
cp -f "$REPO_ROOT/runtime/bin/gstack-swarm-lock.mjs" "$GSTACK_DEST/bin/gstack-swarm-lock.mjs"
cp -f "$REPO_ROOT/runtime/bin/gstack-test-matrix.mjs" "$GSTACK_DEST/bin/gstack-test-matrix.mjs"
cp -f "$REPO_ROOT/runtime/bin/gstack-dispatch.mjs" "$GSTACK_DEST/bin/gstack-dispatch.mjs"
chmod +x "$GSTACK_DEST/bin/gstack-swarm-lock.mjs" "$GSTACK_DEST/bin/gstack-test-matrix.mjs" "$GSTACK_DEST/bin/gstack-dispatch.mjs"

mkdir -p "$HOME/.local/bin"
cp -f "$REPO_ROOT/runtime/bin/gstack.sh" "$HOME/.local/bin/gstack"
chmod +x "$HOME/.local/bin/gstack"

if [ "$DO_SERVER" = 1 ]; then
  echo "==> [4/7] server: source-only runtime, skipping dependency install and native build."
elif [ "$SKIP_RUNTIME" = "1" ]; then
  echo "==> [4/7] --skip-runtime: skipping dependency install and native build."
else
  echo "==> [4/7] Installing dependencies & compiling native binaries + upstream skills..."
  (
    cd "$GSTACK_DEST"
    bun install
    echo "agy" > .gstack-installed-hosts
    bash scripts/build.sh
    bun run build:diagram-render
    if [ "${SKIP_BROWSER_DOWNLOAD:-0}" != "1" ]; then
      npx playwright install chromium
    fi
  )
fi

if [ "$DO_AGY" = 1 ]; then
  echo "==> [5/7] Deploying global Antigravity plugin to $PLUGIN_DEST..."
  (cd "$GSTACK_DEST" && bun --no-env-file --config=/dev/null scripts/gen-skill-docs.ts --host agy)
  rm -rf "$PLUGIN_DEST"
  mkdir -p "$(dirname "$PLUGIN_DEST")"
  cp -R "$REPO_ROOT/plugin" "$PLUGIN_DEST"

  for skill_dir in "$GSTACK_DEST"/.agy/skills/*; do
    [ -d "$skill_dir" ] || continue
    skill_name="$(basename "$skill_dir")"
    dst="$PLUGIN_DEST/skills/$skill_name"
    rm -rf "$dst"
    cp -R "$skill_dir" "$dst"

    base_name="${skill_name#gstack-}"
    src_skill="$GSTACK_DEST/$base_name"
    if [ -d "$src_skill" ]; then
      for sub in references templates specialists sections; do
        if [ -d "$src_skill/$sub" ]; then
          mkdir -p "$dst/$sub"
          for f in "$src_skill/$sub"/*; do
            [ -f "$f" ] || continue
            case "$f" in *.tmpl) continue ;; esac
            [ -f "$dst/$sub/$(basename "$f")" ] || cp "$f" "$dst/$sub/"
          done
        fi
      done
    fi
    printf 'gstack-swarm' > "$dst/.gstack-owned"
  done

  (
    cd "$GSTACK_DEST"
    . bin/gstack-state-root.sh
    . bin/gstack-install-registry.sh
    gstack_state_root_select
    GSTACK_STATE_ROOT="$_gstack_sr_root"
    VER="$(tr -d '\r\n' < VERSION)"
    gstack_install_registry_upsert "agy" "global" "-" "$PLUGIN_DEST/skills" "$GSTACK_DEST" "$GSTACK_DEST" "$VER" "true" "committed"
  )
else
  echo "==> [5/7] Antigravity: skipped (target=$TARGET)."
fi

if [ "$DO_SERVER" = 1 ]; then
  echo "==> [6/7] Deploying gstack skills, role agents and otto hooks for every session on this server..."
  rc=0
  node "$REPO_ROOT/scripts/install-claude.mjs" --gstack-root "$GSTACK_DEST" --skip-plugin || rc=$?
  if [ "$rc" = 3 ]; then echo "Warning: some same-named skills/agents were left alone (see above)." >&2
  elif [ "$rc" != 0 ]; then echo "Error: skill deployment failed" >&2; exit "$rc"; fi
  node "$REPO_ROOT/scripts/install-otto-hooks.mjs" || { echo "Error: otto hooks failed" >&2; exit 1; }
elif [ "$DO_CLAUDE" = 1 ]; then
  echo "==> [6/7] Deploying Claude Code skills, role agents and hooks plugin..."
  if command -v claude >/dev/null 2>&1 || [ -d "$HOME/.claude" ]; then
    rc=0
    node "$REPO_ROOT/scripts/install-claude.mjs" --gstack-root "$GSTACK_DEST" || rc=$?
    if [ "$rc" = 3 ]; then echo "Warning: some same-named skills/agents were left alone (see above)." >&2
    elif [ "$rc" != 0 ]; then echo "Error: Claude Code deployment failed" >&2; exit "$rc"; fi
  else
    echo "Warning: Claude Code not found (no claude command, no ~/.claude): skipped." >&2
  fi
else
  echo "==> [6/7] Claude Code: skipped (target=$TARGET)."
fi

echo "==> [7/7] Running verification tests & gstack doctor..."
(cd "$REPO_ROOT" && node --test tests/*.test.mjs)
if [ "$DO_SERVER" = 1 ]; then
  # A source-only runtime has no compiled tools, so check what sessions need: the skill-load helper.
  probe="$("$GSTACK_DEST/bin/gstack-skill-load" preamble "$GSTACK_DEST/review/sections/preamble.md" | grep -m1 'gstack shared preamble' || true)"
  case "$probe" in *"gstack shared preamble"*) echo "    skill-load probe ok: $probe" ;; *) echo "Error: skill-load probe failed: $probe" >&2; exit 1 ;; esac
else
  "$HOME/.local/bin/gstack" doctor
fi
SUMMARY=""
if [ "$DO_AGY" = 1 ]; then
  SUMMARY="Antigravity: $(find "$PLUGIN_DEST/skills" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ') skills"
fi
if [ "$DO_SERVER" = 1 ] || { [ "$DO_CLAUDE" = 1 ] && [ -d "$HOME/.claude/skills" ]; }; then
  owned="$(find "$HOME/.claude/skills" -mindepth 2 -maxdepth 2 -name .gstack-swarm-owned | wc -l | tr -d ' ')"
  if [ "$DO_SERVER" = 1 ]; then SUMMARY="otto server: ${owned} skills + role agents + otto hooks, source-only runtime"
  else SUMMARY="${SUMMARY:+$SUMMARY; }Claude Code: ${owned} skills + role agents + hooks plugin"; fi
fi
echo "SUCCESS! GStack Swarm (${SUMMARY}) is live on one shared runtime ($GSTACK_DEST). Ensure ~/.local/bin is on your PATH."
