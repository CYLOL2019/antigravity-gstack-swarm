# Antigravity GStack Swarm (`antigravity-gstack-swarm`)

> **Full-Runtime Port of [Garry Tan's `gstack`](https://github.com/garrytan/gstack) + Dual-Environment Exhaustive QA Matrix & Zero-Trust Multi-Agent `/swarm` Engine for Google Antigravity 2.0 (`v1.1.0`)**
>
> 将 Y Combinator 总裁 Garry Tan 开源的 [`garrytan/gstack`](https://github.com/garrytan/gstack) 全部底层能力（**68 个专业技能、170+ CLI 防伪账本与扫描器、5 大原生编译二进制、9 专家并行审查团**）深度移植至 **Google Antigravity 2.0 IDE**，并独创 **「测设分离（测试设计师 + 全量测试执行师）+ 本地与线上服务器双环境从 0 逐项清零门禁（`gstack test-matrix`）」**，彻底根治 AI 开发中“漏测按钮”与“本地正常、部署上服务器就崩”的返工顽疾。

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
| **Antigravity 2.0 Global Plugin (`~/.gemini/config/plugins/`)** | No | **Yes (68 Skills + Rules + Enforced Hooks)** |
| **Compiled Native Binaries (`browse`, `design`, `make-pdf`, `diagram`, `cso`)** | Manual / Partial on Win | **1-Click Automated Build (Win/macOS/Linux)** |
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
        QALocal -->|"gate --env local: 100% PASS"| Rev["@reviewer-cso<br/>gstack gate-diff + 9-Specialist Review Army<br/>+ gstack cso"]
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
```powershell
git clone https://github.com/cxbrucewayen/antigravity-gstack-swarm.git
cd antigravity-gstack-swarm
pwsh -ExecutionPolicy Bypass -File .\install.ps1
```

### macOS & Linux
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
