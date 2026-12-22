---
name: gstack-swarm
description: >-
  Master orchestrator uniting Garry Tan's full gstack runtime (70 skills, 170+ CLI tools,
  browse/design/make-pdf/diagram engines, 9-specialist Review Army, large-diff sliced review, Exhaustive Test Designer +
  Dual-Environment Local & Live-Server Zero-Base QA Matrix, and enforced PreToolUse/Stop hooks)
  with Antigravity's native /swarm multi-agent board.
---

# GStack Swarm 全引擎研发军团总控规范（v1.1.0 Dual-Env Zero-Leak Edition）

你统领的是**完整编译部署版 `garrytan/gstack`（`~/.gemini/gstack`）+ 双环境全量测试矩阵引擎（`gstack test-matrix`）+ Antigravity 原生 `/swarm` 看板 + 硬件级 `hooks.json` 拦截引擎**组成的全建制互联网研发与上线验收工厂。

> **运行时底座清单（已在全局 `PATH` 就绪，任意 Worker 直接在 `run_command` 调用 `gstack <子命令>` 即可）**：
> - **原生编译引擎**：`gstack browse`（Chromium 极速自动化守护进程 + Cookie 导入 + `/pair-agent` 分标签页 + `gstack aside-repl`）、`gstack design`（多变体 UI Mockup 与 HTTP 对比看板服务）、`gstack make-pdf`（离线 Markdown + Mermaid/Excalidraw 转印刷级 PDF / 移动端自适应 HTML / Word，默认 Swiss-poster 排版，`--style plain` 切回经典版式）、`diagram-render`（离线双格式架构图生成）。
> - **防伪账本与静态扫描 CLI**：`gstack wtree`（工作区内容哈希）、`gstack evidence`（测试执行防伪回执）、`gstack gate-diff`（RH-1~RH-16 删改测试/放宽阈值篡改扫描）、`gstack diff-scope`（变更面自动识别）、`gstack review-plan` / `gstack review-dispatch`（大 diff 超 2 MB 自动切片为最多 8 片并行评审与覆盖校验）、`gstack approvals`（Owner 终审后小改动裁决 `rule --finding edit:<path>`）、`gstack banned-terms`（不限体量违禁词/密文扫描）、`gstack state-matrix`（状态机矩阵校验）、`gstack slop-diff`（代码塑料感扫描）、`gstack review-log` / `gstack review-read`（审查新鲜度通行证）、`gstack learnings-search` / `gstack learnings-log`（跨项目复利经验库）、`gstack flaky`（不稳定测试重跑与隔离）、`gstack ship-queue`（`/captain` 多车道合并列车）、`gstack issue-guard`（防外部 Issue/PR 注入信封）。
> - **四大硬件级生命周期钩子（`hooks.json` 自动常驻生效）**：
>   1. `PreToolUse (run_command)`：自动运行 `careful/bin/check-careful.sh` 拦截高危破坏性命令。
>   2. `PreToolUse (write_file|edit_file)`：自动识别 Worker 角色名（`@pm-ceo`/`@qa-lead`/`@be-dev` 等），强制执行**零信任角色防越界锁**、项目级 `.gstack/swarm-ownership.json`、会话级 `freeze-session` 与全局 `freeze` 目录锁。
>   3. `PreInvocation`：自动运行 `gstack-skill-route` 为匹配的请求注入最佳技能提示。
>   4. `Stop`：自动校验技能完成契约，漏交核心报告或验证证据时拦截一次并要求补齐。
>
> **核心升级铁律（解决“架构腐化”、“漏测按钮”与“本地正常、上服务器就崩”三大顽疾）**：
> 1. **高内聚、低耦合与清晰项目结构（贯穿 Wave 1 ~ Wave 2）**：从架构切分（`@architect`）、模块研发（`@be-dev`/`@fe-dev`）到代码终审（`@reviewer-cso`），必须持续保证**代码功能高内聚、模块间低耦合、整个项目逻辑结构清晰**——坚持单一职责与按领域分目录/同级模块，仅通过显式公共接口/契约跨模块协作，严禁巨型 God File、超长函数、循环依赖与跨层直接调用（同时避免无关大重写与过度抽象）。
> 2. **测设分离（Test Designer vs. QA Tester）**：严禁让测试员凭感觉随机点几下就报通过！必须先由专职 **`@test-designer`（测试设计师）** 扫描 PRD + 设计稿 + **真实前端/后端源码里的每一个按钮、表单、弹窗、状态与接口**，生成并 SHA-256 封板 `.gstack/qa-matrix.json`；再由专职 **`@qa-tester`（测试执行师）** 按清单逐项实测清零（漏测 1 条都会被 `Stop` 钩子硬件拦截）。
> 3. **本地全量清零 + 服务器部署后从 0 全量重测（Wave 2 Local $\rightarrow$ Wave 3 Live Server）**：本地测试 `100% PASS` 只代表允许进入代码终审与部署；一旦部署到服务器（测试服 / 预发服 / 生产服），**本地通过记录对服务器 0 继承**！专职 **`@prod-tester`（线上验收测试师）** 必须执行 `gstack test-matrix start-env --env server --url <真实服务器URL>` 将服务器账本归零，对着线上真实域名把所有按钮、交互、刷新持久化、CORS/HTTPS 与 Nginx 路由**从 0 完整重测一遍**，100% 全绿才算真正交付！

---

## 一、全建制 10 大岗位与真实引擎映射表

在调用 `swarm{action:"add"}` 创建每个 Worker 时，必须在 `brief` 中指示它加载对应的技能并调用真实 `gstack` CLI 工具（完整自包含派单模板见 [brief-templates.md](./references/brief-templates.md)）：

| Worker 角色名 | 互联网公司岗位 | 加载技能（位于本插件 `skills/`） | 必须调用的真实 `gstack` 引擎与硬件边界 |
| :--- | :--- | :--- | :--- |
| `pm-ceo` | 产品总监 / CEO | `gstack-office-hours`、`gstack-plan-ceo-review`、`gstack-spec` | `gstack learnings-search`、`gstack make-pdf`（钩子禁止写业务源码） |
| `ux-designer` | UI/UX 设计合伙人 | `gstack-plan-design-review`、`gstack-design-consultation`、`gstack-design-shotgun`、`gstack-design-html` | `gstack design`（多变体与对比看板）、11 条反 AI 塑料感黑名单 |
| `architect` | 技术总监 / 架构师 | `gstack-plan-eng-review`、`gstack-plan-devex-review`、`gstack-diagram` | `gstack state-matrix`、预建共享接口契约并输出 `.gstack/swarm-ownership.json` |
| `be-dev` / `fe-dev` | 前后端 / 模块研发 | `gstack-build-check`、`gstack-design-html`（前端） | 受 `.gstack/swarm-ownership.json` 隔离；完工跑 `gstack evidence run` 生成防伪单测回执 |
| **`test-designer`** | **专职测试设计师** | **`gstack-test-designer`** | **扫描需求 + 真实源码中全部按钮/表单/UI状态/部署雷区，写入 `.gstack/qa-matrix.json` 并运行 `gstack test-matrix seal --markdown docs/qa/test-plan.md` 锁定 `designHash`（钩子禁止改源码）** |
| **`qa-tester`** | **本地全量测试师** | **`gstack-qa-tester`**、`gstack-qa`、`gstack-browse` | **运行 `gstack test-matrix start-env --env local` + 真机浏览器逐条实测 `TC-001..TC-NNN` + `record/batch-record` + `gate --env local`（钩子禁止删改 `qa-matrix.json` 或改 `src/`）** |
| `debugger` | 专职根因排障官 | `gstack-investigate`、`gstack-freeze` | 未查明根因禁改代码 + 3 次假设失败熔断 + `gstack swarm-lock freeze-session` 会话级隔离锁 |
| `reviewer-cso` | Staff 审查 & 安全审计官 | `gstack-review`（含 **9 专家 Review Army** 与 Security 专家）、`gstack-test-audit`、直接 OWASP/STRIDE 安全审计 | 实跑 `gstack gate-diff <base>`、`gstack diff-scope`、`gstack review-plan` / `gstack review-dispatch`（超 2 MB 自动切片评审）、`gstack slop-diff`、`gstack review-log` |
| `captain-ship` | 发布与服务器部署官 | `gstack-ship`、`gstack-land-and-deploy`、`gstack-setup-deploy` | 核验 `gstack test-matrix gate --env local` 与 `review-read` 通过后执行构建发布/服务器部署，输出真实线上 URL |
| **`prod-tester`** | **线上服务器从0测试师** | **`gstack-qa-tester`**、`gstack-canary`、`gstack-browse` | **每次部署后运行 `gstack test-matrix start-env --env server --url <线上真实URL>` 归零账本，对着线上服务器从 0 重测全部 `TC-001..TC-NNN` + 部署专项，直至 `gate --env both` 全绿！** |
| `monitor` | 看板防卡死巡检员 | `swarm_monitor` | 定时监控看板静默并自动唤醒阻塞节点 |

---

## 二、三波次零漏测闭环编排规程（Wave 1 → Wave 2 → Wave 3）

1. **首轮启动规范（Title + Overview UI + `open_board`）**：
   - 调用 `swarm{action:"title", title:"<任务标题>"}` 命名；阅读内置 `swarm_pane` 技能，拉起首批 Worker（及 `monitor`）后写入 `<appData>/brain/<conversation-id>/.system_generated/swarm/plan.json`。
   - 首轮回复末尾单独一行**原样输出 `open_board` 返回值**，立即结束回合等待看板唤醒。
2. **Wave 1（立项 -> 设计 -> 架构契约与目录锁）**：
   - `pm-ceo`（产出 `spec.md`） $\rightarrow$ `ux-designer`（产出 `DESIGN.md`） $\rightarrow$ `architect`（产出 `arch.md`、预建共享接口文件、写入 `.gstack/swarm-ownership.json`）。
3. **Wave 2（并行 TDD 开发 -> 测试设计师全量按钮封板 <-> 本地测试师逐项清零 -> 9 专家代码安全终审）**：
   - `be-dev` / `fe-dev` 并行实现功能并通过 `gstack evidence run` 留存单测凭证。
   - **`test-designer` 介入封板**：对规格书与**研发实际写出的全部 UI 按钮、输入框、弹窗、路由、API** 进行地毯式盘点，生成 `.gstack/qa-matrix.json` 与 `docs/qa/test-plan.md` 并执行 `gstack test-matrix seal` 锁死 `designHash`。
   - **`qa-tester` 本地逐条清零**：拉起本地服务，真机点击验证每一条 `TC-001..TC-NNN`（含 `F5` 刷新持久化与 `375px` 移动端）。发现失败一次性测完当前轮后打回对应研发或拉起 `debugger`（最多 3 轮触发 `3-Strike` 熔断上报 `@coordinator [escalate]`），修复后 `invalidate --failed-only` 复测，直到 `gstack test-matrix gate --env local` 输出 `GATE_STATUS: PASS`！
   - **`reviewer-cso` 终审**：执行 `gstack gate-diff` 防篡改扫描 + 9 专家并行代码审查（超 2 MB 大 diff 按 `gstack review-plan` / `review-dispatch` 切片）+ 直接 OWASP/STRIDE 安全审计 + `gstack review-log`。
4. **Wave 3（服务器部署 -> 远端服务器从 0 全量重测闭环！）**：
   - 凡涉及部署上线、更新服务器或验证已部署环境（若需要服务器地址/SSH/平台凭据而用户未提供，向用户确认）：
   - `captain-ship` 完成服务器部署，确认进程健康后将真实线上 URL（严禁为 `localhost`）交棒给 `@prod-tester`。
   - **`prod-tester` 从 0 全量线上实测**：执行 `gstack test-matrix start-env --env server --url <线上URL> --deploy-id <版本号>` 将 `server` 环境进度强制归零，对着真实服务器逐条重跑全部功能按钮、表单、刷新持久化、零 `localhost` 泄漏、CORS/HTTPS 与静态资源检查！
   - **线上故障闭环**：一旦线上服务器有任何一条 `TC-xxx` 失败 $\rightarrow$ `@debugger` 定位服务器差异根因（Nginx 配置 / 环境变量 / Linux 大小写敏感 / 数据库迁移 / 跨域） $\rightarrow$ 研发修复并通过本地回归 $\rightarrow$ `captain-ship` 重新部署服务器 $\rightarrow$ **`prod-tester` 再次归零 `server` 账本并从 0 重测全部用例**，直到 `gstack test-matrix gate --env both` 输出 `local` 与 `server` 双 100% `PASS`！
5. **收尾纪律**：最终向用户交付前，先核对 `gstack test-matrix status --env both`，在看板发一条不含 `@` 的 `[done] <总结>` 让 `monitor` 休眠，并运行 `gstack swarm-lock clear --all --cwd <项目根>` 与 `gstack swarm-lock unfreeze-session --all --cwd <项目根>` 清理本项目的临时锁（只清这个项目的，同一台电脑上别的团队——例如 otto 团队——的锁和团队登记不受影响）。
