# antigravity-gstack-swarm — notes for agents working on this repo

One gstack runtime (`~/.gemini/gstack`, version pinned in `runtime/GSTACK_VERSION`), two host shells with the same rules:

| Path | What |
| :--- | :--- |
| `plugin/` | Antigravity plugin (hooks speak Antigravity's payload; deployed to `~/.gemini/config/plugins/gstack-swarm`) |
| `claude-plugin/` | Claude Code hooks plugin (`gstack-swarm@gstack-swarm`, marketplace = repo root `.claude-plugin/marketplace.json`) |
| `claude/skills`, `claude/agents` | Claude Code `gstack-swarm` / `gstack-investigate` skills and the 9 `gstack-<role>` agents |
| `shared/hooks/` | **Canonical** host-neutral hook modules (`lib-paths`, `gate-rules`, `win-browse-daemon`). Edit here, then `node scripts/sync-shared.mjs`; the copies in both plugins must stay identical (a test checks). |
| `runtime/bin/gstack-swarm-lock.mjs` | Shared role-lock engine (role from transcript on Antigravity, from `agent_type` on Claude Code; role-keyed locks/freezes). Also bundled into `claude-plugin/hooks/` by the sync script. |
| `scripts/install-claude-skills.mjs` | Turns the runtime's committed Claude render into `~/.claude/skills/gstack-<name>` (paths -> `~/.gemini/gstack`, LF, ownership marker `.gstack-swarm-owned`) |
| `scripts/install-claude.mjs` | Claude half of both installers (skills, agents, plugin; `--uninstall`) |

Rules:
- A decision belongs in `shared/hooks/gate-rules.mjs` or the lock engine, never in one host's hook; host hooks only translate payloads and answers. Antigravity behaviour must not change.
- Claude Code hooks stay silent to mean "no opinion" (an explicit `allow` would skip the user's permission prompt).
- `npm test` must pass (Antigravity and Claude Code suites). CI also rejects hardcoded personal paths.
- Install targets: `install.ps1 -Target agy|claude|both [-SkipRuntime]`, `install.sh --target agy|claude|both|server`. `server` = otto / CC Desk Tunnel host: source-only runtime + skills + agents + otto hooks in `~/.claude/settings.json` (`scripts/install-otto-hooks.mjs`). On otto, role boundaries are enforced on the device: `gstack swarm-run` (= `gstack-swarm-lock.mjs run`) runs a role's script under a macOS sandbox profile, or audits it from `git status` elsewhere; the server hook only checks the command shape.
- Never install upstream gstack's Claude flavour into `~/.claude/skills/gstack` next to this (1.3 GB there, duplicate short-named skills).
