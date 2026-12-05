# Antigravity GStack Swarm (`antigravity-gstack-swarm`)

> **Full-Runtime Port of [Garry Tan's `gstack`](https://github.com/garrytan/gstack) + Dual-Environment Exhaustive QA Matrix & Zero-Trust Multi-Agent `/swarm` Engine for Google Antigravity 2.0 (`v1.1.0`)**
>
> 将 Y Combinator 总裁 Garry Tan 开源的 [`garrytan/gstack`](https://github.com/garrytan/gstack) 全部底层能力（**67 个专业技能、170+ CLI 防伪账本与扫描器、4 大原生编译/渲染引擎、9 专家并行审查团、超 2 MB 大 diff 切片评审与大型 PR `/gstack-ship` 支持**）深度移植至 **Google Antigravity 2.0 IDE**（同一套岗位也能在 **Claude Code / otto** 里跑），并独创 **「测设分离（测试设计师 + 全量测试执行师）+ 本地与线上服务器双环境从 0 逐项清零门禁（`gstack test-matrix`）」**，彻底根治 AI 开发中“漏测按钮”与“本地正常、部署上服务器就崩”的返工顽疾。

[![CI](https://github.com/cxbrucewayen/antigravity-gstack-swarm/actions/workflows/ci.yml/badge.svg)](https://github.com/cxbrucewayen/antigravity-gstack-swarm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-orange.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-blue.svg)](#quick-start--一键安装)
[![Antigravity](https://img.shields.io/badge/Antigravity-2.0%20%2B%20%2Fswarm%20v1.1.0-10B981.svg)](#architecture--核心架构)

---

## Why This Exists / 为什么要做这个项目？

Upstream [`garrytan/gstack`](https://github.com/garrytan/gstack) is an extraordinary virtual engineering workflow, **but out of the box on Antigravity 2.0 IDE — and in real production deployments — teams hit two major walls**:
1. **Host & Concurrency Gaps**: Upstream `--host agy` targets the legacy CLI directory, marks safety hooks `advisory` (zero enforcement), suppresses `REVIEW_ARMY` (the 9 parallel code-review specialists), and uses a single global `~/.gstack/freeze-dir.txt` that blocks parallel teammates.
2. **Exploratory QA & "Works on Localhost, Breaks on Server" Blind Spots**: Single-agent exploratory QA clicks 3~5 obvious buttons, skips 60% of modals/forms/edge states, and treats a passing deploy command or passive `/canary` check as "live" — leading to endless post-deploy debugging when CORS, Nginx SPA `F5` routing, `localhost` bundle leaks, missing env vars, or Linux case-sensitivity break on the real server.

**`antigravity-gstack-swarm` (`v1.1.0`) solves all of these at the architecture & hook layer:**

| Capability / 能力对比 | Upstream `gstack` (`--host agy`) | `antigravity-gstack-swarm` (`v1.1.0`) |
| :--- | :---: | :---: |
| **Antigravity 2.0 Global Plugin (`~/.gemini/config/plugins/`)** | No | **Yes (67 Skills + Rules + Enforced Hooks)** |
| **Compiled Native Engines (`browse`, `design`, `make-pdf`, `diagram-render`)** | Manual / Partial on Win | **1-Click Automated Build (Win/macOS/Linux)** |
| **170+ CLI Ledgers (`wtree`, `evidence`, `gate-diff`, `test-matrix`, `learnings`)** | Bash-only | **Universal `gstack` CLI in PowerShell, CMD & Bash** |
| **9-Specialist Parallel Review Army (`REVIEW_ARMY`)** | Suppressed | **Fully Unlocked & Wired to Subagents / Swarm** |
| **Exhaustive Button/Feature Test Design vs. Execution Split** | Single ad-hoc `/qa` | **`@test-designer` (SHA-256 Sealed Matrix) + `@qa-tester` (Zero-Skip Gate)** |
| **Post-Deploy Live Server Verification** | Passive `/canary` watch | **Zero-Base 100% Full Re-Test from 0 (`@prod-tester`, rejects `localhost`)** |
| **Zero-Trust Auto-Role File & Anti-Tamper Guards** | None (Global-only freeze) | **Coordinator Immunity + Role Ownership + QA Matrix Tamper Guard + Session Freeze** |

---

## Architecture / 核心三波次架构 (`v1.1.0`)

```mermaid
flowchart TB
    User["User / 开发者"] -->|"/swarm Launch"| Coord["Swarm Coordinator (研发总监 / 总控)"]

    subgraph Wave1["Wave 1: Product, Anti-Slop Design & Architecture Contracts"]
        PM["@pm-ceo<br/>gstack-office-hours<br/>gstack-plan-ceo-review"] --> UX["@ux-designer<br/>gstack-plan-design-review<br/>11 AI-Slop Blacklist + DESIGN.md"]
        PM --> Arch["@architect<br/>gstack-plan-eng-review<br/>.gstack/swarm-ownership.json"]
        UX --> Arch
    end

    subgraph Wave2["Wave 2: Parallel TDD Dev + Exhaustive Local QA Matrix + 9-Specialist Audit"]
        Dev["@be-dev & @fe-dev<br/>TDD + gstack evidence"] --> TD["@test-designer<br/>gstack-test-designer<br/>Scans PRD + Every Code Button/Form<br/>gstack test-matrix seal (SHA-256)"]
        TD --> QALocal["@qa-tester (--env local)<br/>gstack-qa-tester + Live Browser<br/>Item-by-Item TC-001..TC-NNN"]
        QALocal <-->|"QA_VERDICT: FAIL<br/>3-Strike Root-Cause Loop"| DBG["@debugger / @dev<br/>gstack-investigate<br/>Session-Scoped Freeze"]
        QALocal -->|"gate --env local: 100% PASS"| Rev["@reviewer-cso<br/>gstack gate-diff + 9-Specialist Review Army<br/>+ Sliced Large-Diff & Security Audit"]
    end

    subgraph Wave3["Wave 3: Server Deploy + Zero-Base Live Server Full Re-Test"]
        Rev --> Ship["@captain-ship<br/>gstack-ship / land-and-deploy<br/>Outputs Live Remote Server URL"]
        Ship --> QAProd["@prod-tester (--env server)<br/>start-env --env server (Resets to 0/N)<br/>Re-tests EVERY Button, F5, CORS, HTTPS & DB from 0"]
        QAProd -->|"Any Server Failure -> Root Cause Fix & Redeploy"| DBG
        QAProd -->|"gate --env both: 100% PASS"| Done["Production Verified & Live"]
    end

    subgraph Hooks["Hardware-Enforced Antigravity Hooks (hooks.json)"]
        H1["PreToolUse (run_command): /careful Destructive Command Guard"]
        H2["PreToolUse (write_file | edit_file): Role Ownership + QA Matrix Tamper Guard + Session Freeze"]
        H3["PreInvocation: Deterministic gstack-skill-route"]
        H4["Stop: Multi-Turn Delivery & 0-Untested QA Matrix Gate"]
    end

    Coord --> Wave1 --> Wave2 --> Wave3
    Hooks -.->|"Enforced on Every Tool Call"| Wave2
    Hooks -.->|"Enforced on Every Tool Call"| Wave3
```

---

## Key Innovations in `v1.1.0` / 核心特性

### 1. Test Designer + QA Tester Separation（测设分离：一个按钮都不漏）
- **`@test-designer`** (`gstack-test-designer`): Performs a **Two-Pass Inventory** — scanning both `spec.md`/`DESIGN.md` AND actual source code (`<button>`, `<form>`, `<input>`, modals, tabs, filters, routes, API endpoints) to generate `.gstack/qa-matrix.json` across 5 mandatory categories (`happy` + F5 reload persistence, `validation_empty_error` + double-click debounce, `ui_states` + `375x812` mobile, `auth_permission`, and `deploy_parity`). Seals the matrix with SHA-256 `designHash` via `gstack test-matrix seal --markdown docs/qa/test-plan.md`.
- **`@qa-tester`** (`gstack-qa-tester --env local`): Physically blocked by `PreToolUse` hooks from editing `src/**` or tampering with `.gstack/qa-matrix.json`. Must execute every `TC-001..TC-NNN` in a real browser (`browser` subagent / `gstack browse`), record proof via `gstack test-matrix record`, and pass `gstack test-matrix gate --env local` (`0 UNTESTED, 0 FAIL`) — enforced automatically by `stop-gate.mjs`!

### Full Internet-Company Role Roster on `/swarm`（完备互联网研发军团编制）
- **`@pm-ceo`** (`gstack-office-hours`, `gstack-plan-ceo-review`): Six forcing questions, anti-sycophancy premise challenge, narrowest MVP wedge, 4 scope modes.
- **`@ux-designer`** (`gstack-plan-design-review`, `gstack-design-consultation`, `gstack-design-shotgun`, `gstack-design-html`): 4 surface classifiers, 7-pass scoring, **11-item AI Slop Blacklist**, 5 interaction states (`Loading / Empty / Error / Success / Partial`), and live HTTP comparison boards (`gstack design`).
- **`@architect`** (`gstack-plan-eng-review`, `gstack-diagram`): Happy/Nil/Empty/Error ASCII dataflows, state-machine validation (`gstack state-matrix`), Error & Rescue matrices, shared contract scaffolding, and `.gstack/swarm-ownership.json`.
- **`@be-dev` / `@fe-dev`** (`gstack-build-check`): Strict Reuse Ladder + Red-Green-Refactor TDD, producing cryptographic working-tree test receipts via `gstack evidence run`.
- **`@debugger`** (`gstack-investigate`): Iron Law (*"No fixes without root cause investigation first"*), **3-Strike Hypothesis Circuit Breaker** (auto-stops and escalates after 3 failed hypotheses), and **Session-Scoped Freeze** (`freeze-session`).
- **`@qa-lead`** (`gstack-qa`, `gstack-browse`): Dual-engine live E2E verification combining Antigravity's visual `browser` subagent and `gstack browse` (~100ms/op Chromium daemon), mobile `375x812` checks, and the 8-dimension Health Score Rubric.
- **`@reviewer-cso`** (`gstack-review`, `gstack-test-audit`, `gstack-ship`): Runs `gstack gate-diff` (catches `RH-1..RH-16` deleted/weakened tests), dispatches the **9-Specialist Parallel Review Army** (with automatic >2 MB large-diff slicing via `gstack review-dispatch`), runs Sideways Sweep + direct OWASP/STRIDE security audit (aligned with upstream gstack v1.104+ removal of `/cso`), supports large-PR `/gstack-ship`, and stamps `gstack review-log` receipts.

### 2. Zero-Base Live Server Full Re-Verification（部署上服务器后强制从 0 全量重测）
- Local `PASS` records **never** carry over to `server`.
- On every deployment, `@prod-tester` runs:
  ```powershell
  gstack test-matrix start-env --env server --url "https://your-live-domain.com" --deploy-id "v1.2.0"
  ```
  - Automatically **rejects `localhost` / `127.0.0.1`** URLs so no agent can fake a server test locally.
  - Archives previous server runs and **resets 100% of `server` cases back to `UNTESTED (0/N)`**.
  - Re-tests every button, form, `F5` deep-link reload (Nginx SPA fallback), zero `localhost` bundle leak, HTTPS/CORS, static assets, and real remote DB persistence from 0 until `gstack test-matrix gate --env both` passes 100%!

### 3. Universal `gstack` CLI & Cryptographic Ledgers
```powershell
gstack test-matrix seal --markdown docs/qa/test-plan.md    # Validate 5 categories & lock SHA-256 designHash
gstack test-matrix start-env --env local --url http://localhost:3000
gstack test-matrix next --env local                        # Pull next untested/failed UI & button cases
gstack test-matrix record --env local --id TC-001 --status PASS --evidence "Screenshot + F5 persisted"
gstack test-matrix start-env --env server --url https://app.example.com --deploy-id sha-9f2c1a
gstack test-matrix gate --env both                         # Requires 100% PASS on BOTH local & live server!
gstack evidence run --label unit -- npm test               # Working-tree-bound unit test receipt
gstack gate-diff main                                      # RH-1..RH-16 test-weakening tamper scanner
gstack doctor                                              # Full installation health audit
```

---

## Quick Start / 一键安装或升级

### Windows (PowerShell 7+ & Git for Windows)
> Prerequisites: [Node.js >= 20](https://nodejs.org/) and [Git for Windows](https://git-scm.com/) (includes Git Bash). Bun and `jq` are installed automatically if missing.

```powershell
git clone https://github.com/cxbrucewayen/antigravity-gstack-swarm.git
cd antigravity-gstack-swarm
pwsh -ExecutionPolicy Bypass -File .\install.ps1
```

### macOS & Linux
> Prerequisites: `node >= 20`, `git`, and `jq`. Bun is installed automatically if missing.

```bash
git clone https://github.com/cxbrucewayen/antigravity-gstack-swarm.git
cd antigravity-gstack-swarm
bash ./install.sh
```

---

## Ready-to-Use `/swarm` Prompts / 一键启动口令

### 1. Full 0-to-1 Product + Server Live Verification Sprint（开发 + 本地全按钮清零 + 服务器从 0 重测全闭环）
```text
/swarm 启动 gstack-swarm 全引擎团队，设计、开发并部署：【你的项目需求与服务器地址】。严格执行三波次闭环：Wave 1 完成痛点收敛、DESIGN.md 与架构目录锁；Wave 2 并行 TDD 开发，由 test-designer 扫描全部按钮与交互封板 qa-matrix.json，由 qa-tester 在本地真机逐条清零并通过 9 专家代码安全终审；Wave 3 部署到服务器后，由 prod-tester 将 server 账本归零，对着线上真实地址从 0 重测全部功能按钮、刷新持久化与跨域配置，直至 gate --env both 全绿！
```

### 2. Exhaustive QA Audit on Existing Local + Deployed App（对现有项目补齐测试设计师清单并双端从 0 验收）
```text
/swarm 启动 gstack-swarm 双端全量验收组：先由 test-designer 地毯式扫描当前代码库的全部页面、按钮、表单、弹窗与接口，生成并封板 .gstack/qa-matrix.json；再由 qa-tester 与 prod-tester 分别对本地环境与线上服务器（<填入服务器URL>）从 0 逐条实测全部用例，抓出所有隐藏 Bug 交 debugger 根治闭环。
```

### 3. Root-Cause Bug Investigation Squad（3 次熔断 + 会话隔离锁排障小组）
```text
/swarm 启动 gstack-swarm 排障组，调查并根治以下故障：【粘贴报错堆栈或复现现象】。严格执行未查明根因禁改代码、会话级 freeze 目录锁、3 次假设失败熔断、红灯回归测试与 gstack evidence 防伪凭证留存。
```

### 4. Pre-Ship Audit & Browser QA Gate（上线前代码、UI 与安全并发门禁）
```text
/swarm 启动 gstack-swarm 上线门禁，并发执行 gstack gate-diff 门禁防篡改扫描、9 专家 Review Army 代码审查（含超 2 MB 大 diff 切片评审）、直接 OWASP/STRIDE 安全审计与真实浏览器 QA 走查打分。
```

---

## Claude Code & otto / 在 Claude Code 里用

The same swarm runs in **Claude Code** too: same `gstack-<name>` skills, same eight roles plus `captain-ship`, same hooks and rules, one shared runtime (`~/.gemini/gstack`, pinned in [`runtime/GSTACK_VERSION`](./runtime/GSTACK_VERSION)).
同一套 swarm 也能在 Claude Code 里跑：技能名、岗位、流程、钩子规则都和 Antigravity 一样，两边共用一份 gstack 运行时。

| 装什么 / What | 装到哪 / Where |
| :--- | :--- |
| 64 skills `gstack-<name>` (upstream gstack's Claude render pointed at the shared runtime, plus `gstack-swarm`, `gstack-investigate`) | `~/.claude/skills/` (~5 MB, LF-only, byte-identical on every machine) |
| 9 role agents `gstack-pm-ceo` … `gstack-captain-ship` | `~/.claude/agents/` |
| Hooks plugin `gstack-swarm@gstack-swarm` (`/careful` guard, role locks by `agent_type` + `/freeze`, skill routing, contract gate) | Claude Code plugin (local directory marketplace = this repo) |

```powershell
pwsh -ExecutionPolicy Bypass -File .\install.ps1                 # both hosts (default)
pwsh -ExecutionPolicy Bypass -File .\install.ps1 -Target claude  # Claude Code only
pwsh -ExecutionPolicy Bypass -File .\install.ps1 -Target claude -SkipRuntime   # reuse ~/.gemini/gstack as is
```
```bash
bash ./install.sh --target claude      # macOS / Linux
bash ./install.sh --target server      # otto / CC Desk Tunnel server (see below)
```

**How to start a team / 怎么开团**：just say it, e.g. `派个团队用 gstack 做：<需求>` or `启动 gstack-swarm 排障组：<报错>` — the `gstack-swarm` skill loads by itself. Single skills: `/gstack-review`, `/gstack-qa`, `/gstack-office-hours` …

**Agent teams** (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) are off by default and the installer never turns them on. With them on, roles become named teammates that message each other and share a task list (Ctrl+T); without them, `gstack-swarm` runs the same roles as subagents and the lead relays hand-offs. Turn them on per project (not globally — named subagents everywhere would become teammates):
```json
// <project>/.claude/settings.json
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "1" } }
```

| | Antigravity `/swarm` | Claude Code |
| :--- | :--- | :--- |
| Spawn a role | `swarm{action:"add"}` | Agent tool, `name` + `subagent_type: gstack-<role>` |
| Coordination | board, `@role`, `#seq` | task list + `SendMessage` |
| Role detection (hooks) | `@role` in the worker transcript | hook input `agent_type` = `gstack-<role>` |
| One worker's freeze | `swarm-lock freeze-session --session <id>` | `swarm-lock freeze-session --role <role>` |
| Board monitor | `monitor` | not needed (idle teammates notify the lead) |

Switches are shared by both hosts (`~/.gstack/config.yaml`): `gstack config set destructive_guard|skill_routing|skill_contracts off`.

**otto / CC Desk Tunnel**: Claude Code runs on the server and changes your computers through `ssh device-… <<'SH' … SH`, so the Write/Edit file hook never sees those writes. The boundary is enforced in two halves instead:

| Where | What |
| :--- | :--- |
| Server (`bash ./install.sh --target server`) | Source-only runtime so skills load, the skills and role agents for every session, and the otto hooks in `~/.claude/settings.json` (`scripts/install-otto-hooks.mjs`): `otto-role-guard.mjs` denies any device command from a `gstack-<role>` agent that is not wrapped as `exec gstack swarm-run --role <its own role>` (it never rewrites or approves anything; the main session is untouched), plus the skill contract gate. The `/careful` guard is not registered there (it would ask). |
| Each computer with projects (`install.sh --target agy\|both`, `install.ps1`) | The full runtime at the pinned version and `gstack swarm-run`: macOS runs the role's script under a `sandbox-exec` profile built from the same rules (`mode=enforce`: out-of-bounds writes fail with `Operation not permitted`); Windows Git Bash and Linux run it and then audit `git status` (`mode=audit`: exit 96 and a list of files, nothing rolled back). |

```text
ssh device-zsh <<'SH'
exec gstack swarm-run --role be-dev <<'ROLE'
cd -- '<project root>'
<commands>
ROLE
SH
```

The lead starts each team with `gstack swarm-lock team-start --cwd <project root>` on that computer (one team per computer; without it role commands are refused with 97) and ends it with `team-stop`. Inside the sandbox a role also cannot touch gstack's own locks, shell startup files, `~/Library/LaunchAgents`, `~/.gitconfig`, the repo's `.git/config` and hooks, PATH directories, the device's `~/.claude`, or run `open`, `osascript`, `launchctl`, `screen`/`tmux`, `claude`, `codex`, `ccdt` or reach the Docker socket (`_allow_docker` in the ownership file opens it per role). Build output, caches, `.git` and `.gstack` stay writable for everyone (`_shared_writable` adds more, e.g. lockfiles). This stops accidental drift, not a determined agent. otto's desktop and web sessions cannot spawn agent-team teammates (Agent SDK), so the swarm runs as subagents there; the protection is the same. `gstack-swarm` still audits role boundaries after each wave on Windows / Linux computers.

Do **not** also install upstream gstack's Claude flavour into `~/.claude/skills/gstack`: it puts the 1.3 GB runtime there and registers short-named duplicates of every skill. Uninstall everything this repo installed with `uninstall.ps1` / `uninstall.sh` (Claude side alone: `node scripts/install-claude.mjs --uninstall`).

---

## Running Tests / 运行自动化测试

```bash
npm test
```

---

## Antigravity Swarm Ecosystem / 矩阵项目

| Repository | Domain |
| :--- | :--- |
| [antigravity-swarm-template](https://github.com/cxbrucewayen/antigravity-swarm-template) | Official-Spec Starter Template (`v0.2.0` Base Chassis) |
| [antigravity-gstack-swarm](https://github.com/cxbrucewayen/antigravity-gstack-swarm) | Full-Stack Software Engineering & Dual-Env QA Team (`v1.1.0`) |
| [antigravity-eureka-research-swarm](https://github.com/cxbrucewayen/antigravity-eureka-research-swarm) | End-to-End Automated Scientific Research |
| [antigravity-accept-paper-swarm](https://github.com/cxbrucewayen/antigravity-accept-paper-swarm) | Paper Writing, Peer-Review Simulation & Rebuttal Revision |
| [antigravity-atlas-figure-swarm](https://github.com/cxbrucewayen/antigravity-atlas-figure-swarm) | Scientific System Overview & Paper Figure Generation |
| [antigravity-lumiere-film-swarm](https://github.com/cxbrucewayen/antigravity-lumiere-film-swarm) | Full-Pipeline AI Microfilm Studio |
| [antigravity-viral-media-swarm](https://github.com/cxbrucewayen/antigravity-viral-media-swarm) | Data-Driven Social Media Operations & Viral Growth |

## Credits & License / 致谢与开源协议

- Built upon and inspired by **[`garrytan/gstack`](https://github.com/garrytan/gstack)** created by [Garry Tan](https://github.com/garrytan) (MIT License).
- Released under the [MIT License](./LICENSE).
