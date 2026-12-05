# gstack-swarm 派单模板（Claude Code 版）

岗位的固定规矩写在 `~/.claude/agents/gstack-<岗位>.md` 里，派单提示词只写**这次任务**的信息。
每份都带上：项目根目录、运行环境（本地 / otto：写明哪台电脑、用哪个 shell 主机；岗位在电脑上的每条命令都包进 `gstack swarm-run`，模板在岗位定义里）、上游产出路径。
团队模式：Agent 工具 `name=<岗位>`、`subagent_type=gstack-<岗位>`；子智能体模式只给 `subagent_type`。

## pm-ceo
```text
需求：<用户需求原文>
项目根：<路径>；运行环境：<本地 / otto>
交付：docs/specs/<slug>-spec.md（slug=<短名>）
交接：有界面 → ux-designer；然后 architect。需要用户拍板的分歧交回总控。
```

## ux-designer
```text
PRD：docs/specs/<slug>-spec.md（摘要：<5 行>）
范围：<需要设计的页面 / 流程>；从零建设计系统：<是/否>
交付：DESIGN.md（需要原型代码时另附 <路径>）
交接：architect
```

## architect
```text
PRD：docs/specs/<slug>-spec.md；设计：DESIGN.md（如有）
并行研发岗位：<be-dev / fe-dev / fullstack-dev …>
交付：docs/specs/<slug>-arch.md；共享契约文件 <src/shared/** 等>；
      .gstack/swarm-ownership.json，格式：
      {"be-dev":{"allow":["src/server/**","tests/api/**"],"deny":["src/client/**"]},
       "fe-dev":{"allow":["src/client/**","tests/ui/**"],"deny":["src/server/**"]}}
交接：总控（附切分方案）
```

## be-dev / fe-dev（name 用岗位名）
```text
规格：docs/specs/<slug>-spec.md、docs/specs/<slug>-arch.md（前端加 DESIGN.md）
你独占：<目录>；不许碰：<目录>（与 .gstack/swarm-ownership.json 一致）
测试命令：<命令>；凭证标签：<模块名>-tests
交接：qa-lead（附启动命令、端口、凭证标签）
```

## debugger
```text
故障：<报错堆栈 / 复现现象>
相关模块：<目录>；QA 复现步骤：<…>
otto：冻结由总控代设，目录 <绝对路径>（找到更小的责任目录就报回总控改）
交接：修好后交 qa-lead 独立复测；3 次假设失败 → 交回总控
```

## qa-lead
```text
待测：<功能 / 页面>；启动：<命令、端口>；研发凭证标签：<…>
规格：docs/specs/<slug>-spec.md；设计：DESIGN.md
交接：缺陷 → 对应研发（或 debugger）；全部达标 → reviewer-cso
```

## reviewer-cso
```text
基线分支：<base>；改动范围：<目录 / PR>
已有凭证：<evidence 标签>；QA 报告：<路径>
交接：阻断问题 → 对应研发并经 qa-lead 复验；清零 → 总控
```

## captain-ship
```text
分支 / PR：<…>；审查凭证：<review-log>；测试凭证：<evidence 标签>
用户是否明确要求推送 / 开 PR：<是 / 否>（否 = 只准备，不推送）
交接：总控（附 Ship 凭证报告）
```
