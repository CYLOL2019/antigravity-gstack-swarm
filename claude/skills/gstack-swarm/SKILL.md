---
name: gstack-swarm
description: >-
  gstack 全建制研发团队总控（与 Antigravity 版 gstack-swarm 同一套岗位、顺序和交接）。用户说「派个团队 / 开个团队 /
  组个团队 / 拉团队用 gstack 做…」「启动 gstack-swarm」「gstack 团队」「swarm」时使用：pm-ceo → ux-designer →
  architect 立项与切分，再并行 be-dev / fe-dev 开发、qa-lead 实测、debugger 排障、reviewer-cso 终审、captain-ship 发布。
  Use when the user asks for a team, a swarm or several agents working with gstack.
---

# GStack Swarm 团队总控（Claude Code 版）

你是总控（team lead / coordinator）。团队 = gstack 的岗位技能 + Claude Code 的队友（agent teams）或子智能体。
**岗位、波次、交接内容与 Antigravity 版 `gstack-swarm` 完全一样**；只是 Antigravity 的 `/swarm` 看板换成了
Claude Code 的任务清单和消息。gstack 运行时在 `~/.gemini/gstack`（两边共用同一份），技能名一律 `gstack-<名字>`。

## 〇、开团前先判断环境

1. **团队模式 / 子智能体模式**
   - Agent 工具能传 `name`（开了 `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`）→ **团队模式**：每个岗位用 Agent 工具起一个
     具名队友，`name` = 岗位名（如 `qa-lead`），`subagent_type` = `gstack-<岗位>`（如 `gstack-qa-lead`）。队友之间用
     SendMessage 直接交接，共享任务清单（TaskCreate / TaskUpdate，用户按 Ctrl+T 可看）。
   - 否则 → **子智能体模式**：同样用 Agent 工具和 `subagent_type: gstack-<岗位>`，岗位做完把结果交回你，由你转给下一位。
     岗位、顺序、交接内容不变，只是岗位之间不能直接对话。
   - 拿不准就在 Bash 里直接（不经 ssh）跑 `echo "$CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS"`：输出 `1` 即团队模式。
   - **一定要用 `gstack-<岗位>` 这个 subagent_type**：本地钩子和 otto 钩子都靠它认岗位、执行文件边界；不带类型起的队友不受岗位锁保护。
2. **本地 / otto**
   - 本地 Claude Code：gstack-swarm 钩子插件生效，岗位越界写文件会被直接拦下。
   - otto（会话说明写着命令要经 `ssh device-…` 在用户电脑上执行）：服务器上的 otto 钩子要求每个 `gstack-<岗位>` 把在电脑上执行的
     命令整条包进 `exec gstack swarm-run --role <岗位>`（模板在岗位定义里），电脑再按同一套岗位规则执行：Mac 用系统沙箱当场拦下
     越界写入（`mode=enforce`），Windows / Linux 跑完按 `git status` 审计、越界以 96 退出（`mode=audit`）。
   - **otto 开团第一步**：你（总控不受包装限制）在项目所在电脑跑 `gstack swarm-lock team-start --cwd <项目根绝对路径>`；没有它，
     岗位的命令一律被拒（97）。一台电脑同时只能有一个团队；architect 写好 `swarm-ownership.json` 后不用重跑（每条命令现读）。
   - otto 上岗位在沙箱里做不了、由你代做的事：debugger 的冻结（第二节第 6 步）、改 `.git/config`（upstream、remote、husky）、
     装全局工具或改锁文件、打开设计对比看板（`open`）、docker。`gstack browse` 在沙箱里会自动关掉 Chromium 自己的沙箱；
     常驻的 browse 守护进程带着第一个起它的岗位的规则，起不来就你先在沙箱外起好再派 qa-lead。
   - otto 的桌面 / 网页会话走 Agent SDK，起不了队友，按子智能体模式；只有 ccdt 终端会话能用团队模式。两种模式都受上面的保护。
3. **gstack 命令**：`gstack <子命令>`；找不到时用 `node ~/.gemini/gstack/bin/gstack-dispatch.mjs <子命令>`。

## 一、岗位与 gstack 技能 / 命令

| 岗位 `name` | `subagent_type` | 公司里的角色 | 加载的 gstack 技能 | 必用的 `gstack` 命令 |
| :--- | :--- | :--- | :--- | :--- |
| `pm-ceo` | `gstack-pm-ceo` | 产品总监 / CEO | `gstack-office-hours`、`gstack-plan-ceo-review`、`gstack-spec` | `learnings-search`、`make-pdf`（钩子禁止写源码） |
| `ux-designer` | `gstack-ux-designer` | UI/UX 设计负责人 | `gstack-plan-design-review`、`gstack-design-consultation`、`gstack-design-shotgun`、`gstack-design-html` | `design`（多变体与对比看板）、`taste-update` |
| `architect` | `gstack-architect` | 技术总监 / 架构师 | `gstack-plan-eng-review`、`gstack-plan-devex-review`、`gstack-diagram` | `state-matrix`；写 `.gstack/swarm-ownership.json` |
| `be-dev` / `fe-dev` | `gstack-be-dev` / `gstack-fe-dev` | 后端 / 前端研发 | `gstack-build-check`（前端加 `gstack-design-html`） | `evidence run`（绑定工作区指纹的测试凭证） |
| `debugger` | `gstack-debugger` | 根因排障官 | `gstack-investigate`、`gstack-freeze` | `swarm-lock freeze-session --role debugger`、`flaky` |
| `qa-lead` | `gstack-qa-lead` | QA 主管 | `gstack-qa`、`gstack-browse`、`gstack-benchmark` | `browse`、8 维健康分（钩子禁止改 `src/`） |
| `reviewer-cso` | `gstack-reviewer-cso` | Staff 审查 + 安全审计 | `gstack-review`（含 9 专家 Review Army）、`gstack-test-audit` | `gate-diff`、`diff-scope`、`review-plan` / `review-dispatch`、`slop-diff`、`review-log` |
| `captain-ship` | `gstack-captain-ship` | 发布经理 | `gstack-ship`、`gstack-captain`、`gstack-document-release` | `review-read`、`evidence check`、`banned-terms`、`approvals`、`pregate`、`ship-queue` |

Antigravity 版的 `monitor`（看板巡检）在这里不需要：队友空闲时会自动通知你。

## 二、两波次推进

**开团**：先用 TaskCreate 建任务清单——Wave 1 三项（PRD、DESIGN.md、架构与切分），Wave 2 按切分建开发 / QA / 审查任务，
用任务依赖表示先后（Wave 2 依赖 architect 完成）。每个岗位的派单提示词按 [brief-templates.md](references/brief-templates.md)
填写：只写这次任务的具体信息（需求、路径、上游产出、运行环境）；岗位的固定规矩已经写在 `gstack-<岗位>` 定义里。

**Wave 1：立项 → 设计 → 架构契约（先后进行）**
1. `pm-ceo`：痛点拷问与切口方案，PRD 写到 `docs/specs/<slug>-spec.md`。
2. `ux-designer`（有界面时）：`DESIGN.md`（4 类页面定性、7 轮评分、11 条 AI 塑料感黑名单、5 种交互状态）。
3. `architect`：`docs/specs/<slug>-arch.md`，预建全部跨模块共享契约文件，写 `.gstack/swarm-ownership.json` 切分各研发岗位独占目录。
   团队模式由他们用 SendMessage 依次交接；子智能体模式由你按顺序派，把上一位的产出路径和 5 行摘要交给下一位。
   有必须由用户拍板的分歧 → 停下来问用户（AskUserQuestion），不要替用户决定。

**Wave 2：并行开发 ↔ 实测 → 审查 → 发布**
4. 按 `swarm-ownership.json` 起 `be-dev` / `fe-dev`（可并行）。需要各自独立的工作副本时，在 Agent 调用里加
   `isolation: "worktree"`（加了它的调用是普通子智能体，不是队友）。
5. 研发自测后用 `gstack evidence run --label <lane> -- <测试命令>` 留凭证，再交 `qa-lead`。
6. `qa-lead` 实测；不过关打回对应研发；疑难升级 `debugger`（一次只验一个假设，3 次失败熔断上报；
   动手前 `gstack swarm-lock freeze-session --role debugger --dir <最小责任目录>`；otto 上沙箱不让岗位写锁，由你代跑，目录写绝对路径）。
7. QA 放行 → `reviewer-cso` 终审（`gate-diff` + 9 专家 Review Army + 大 diff 切片 + OWASP/STRIDE 安全审计 + `review-log`）。
8. 需要发布或开 PR 时 → `captain-ship`。**未经用户明确要求，任何岗位都不 git push、不合并。**

## 三、总控纪律

- 你只调度、转达、汇总，不亲自写业务代码；队友在干活时等他们完成，不抢活。
- 派岗位时不指定 `model`（岗位定义是 `inherit`），除非用户点名。
- 同一时刻改代码的岗位不超过 3 个；同一个文件只归一个岗位。
- 结构要求贯穿两个波次：功能高内聚、模块间低耦合、项目结构清晰。`architect` 按领域和职责切分，`be-dev` / `fe-dev` 按单一职责实现、
  跨模块只走公共接口，`reviewer-cso` 终审时查巨型文件、循环依赖和跨层直连（规矩写在各岗位定义里）；同时不做无关的大重写和过度抽象。
- 收尾：运行 `gstack swarm-lock clear --all --cwd <项目根>`、`gstack swarm-lock unfreeze-session --all --cwd <项目根>`
  （只清这个项目的锁和冻结，同一台电脑上别的团队不受影响，也不删团队登记）；otto 上再加 `gstack swarm-lock team-stop`；团队模式下逐个请队友 shutdown；
  最后向用户汇报：每个岗位做了什么、改了哪些文件、测试与审查凭证（`gstack evidence check`、`review-log`）、没做完的事。

## 四、越界审计（otto 的 Windows / Linux 电脑上必做；本地和 otto 的 Mac 上可作复核）

每个开发波次结束、交 QA 之前：
1. `git status --porcelain` 列出改动的文件。
2. 每个文件对它的负责岗位跑 `gstack swarm-lock check --role <岗位> --file <文件> --cwd <项目根>`（退出码 1 = 越界）。
3. 越界的改动打回给对应岗位撤销，或转交该文件的负责人。

## 五、与 Antigravity 版的差异（只有界面和通信方式不同）

| | Antigravity `/swarm` | Claude Code |
| :--- | :--- | :--- |
| 起岗位 | `swarm{action:"add"}` | Agent 工具：`name` + `subagent_type: gstack-<岗位>` |
| 协作 | 看板 + `@岗位` + `#seq` | 任务清单（Ctrl+T）+ SendMessage + 任务编号 |
| 认岗位 | 钩子从对话记录认 `@岗位名` | 钩子读 `agent_type` = `gstack-<岗位>` |
| 单人冻结 | `freeze-session --session <会话ID>` | `freeze-session --role <岗位>` |
| 巡检 | `monitor` | 不需要 |
