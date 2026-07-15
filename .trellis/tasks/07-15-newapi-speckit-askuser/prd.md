# 接入 NewAPI/GPT provider + spec-kit 式流程 + ask-user 支持

## Goal

三件相对独立、但都作用在 `apps/worker` 的 agent 生成流程上的增强,目标是让本地能用用户自己的 NewAPI 网关跑（而不是 DeepSeek/Anthropic）、让生成流程按"先想清楚再写"的纪律走（借鉴 spec-kit 的方法论）、并让 agent 在需要用户做选择时有真正的结构化提问能力（而不是现状的"纯文本硬编码猜"）。用户的总体取向是优先质量/正确性,不是最小实现。

## Background / Known Context

- Provider 切换的口子已经存在（`apps/worker/src/config.ts` `resolveProviderEnv`），DeepSeek 分支就是"把 `ANTHROPIC_BASE_URL`/`ANTHROPIC_AUTH_TOKEN` 指向一个 Anthropic 协议兼容端点"的现成范例。
- 已用用户提供的真实 token 实测 `https://ai-hub.best`：`claude-*` 系列模型在该 token 的分组下完全没有可用渠道（503），但 `gpt-5.4`/`gpt-5.4-mini` 走 `/v1/messages`（Anthropic 协议）能拿到正确格式的响应，且**工具调用（tool_use）也能正确转译**（细节见 `research/newapi-provider.md`）。该 token 已经在对话里明文出现过，用户已被提醒尽快在网关后台轮换。
- Spec-kit（`github/spec-kit`）本身的 CLI/Python/git 分支机制不适合直接装进这个产品的一次性 e2b 沙箱（原因见 `research/spec-kit.md`），但"先 specify、再 plan、再 tasks、最后 execute"的方法论可以用现有的 5 个沙箱工具直接复刻，把 spec/plan/tasks 写成项目目录里的普通 markdown 文件。
- Claude Agent SDK 本身就内置了一个 `AskUserQuestion` 工具（结构化多选题，`research/ask-user-sdk.md` 有完整字段），通过 `request_user_dialog` control request + `onUserDialog` 回调 + 可续传的 `session_id` 支持"问完可以先挂起、之后再续上原会话回答"。但当前 agent-run 的 BullMQ worker `concurrency: 1`（全局一次只跑一个 run），意味着"在回调里死等用户回答"会把所有其他项目的 run 全部卡住——必须走"挂起本次 run、之后用 `resume: sessionId` 续接"的模式,而不是简单阻塞。

## Assumptions (temporary)

- `AskUserQuestion` 的具体 `dialogKind` 字符串值需要在实现时通过实跑一次触发来确认（SDK 类型定义里没有直接写死这个字符串，需要观察实际 control request）。
- ai-hub.best 网关的多轮 tool_result 往返、并行工具调用、prompt caching、流式事件在真实的几十轮 agent run 里尚未验证，只验证了单轮。

## Open Questions

已全部收敛（见下方 Decision 记录），无遗留阻塞项。

## Decision (ADR-lite)

**Context**: R2/R3 各有明显复杂度分叉的两条路径，需要用户拍板投入到哪一档。

**Decision**:
- R2（spec-kit 触发范围）：**同一个 run 内自我判断**，不新建独立分类 agent/run。在
  `systemPrompt.ts` 里让 agent 自己第一步先判断这次请求是 Trivial/Simple(直接写代码)
  还是 Moderate/Complex(先走 specify→plan→tasks→execute)，在同一次 `query()` 调用里
  分支行事——像 Trellis 自己的 brainstorm skill 一样是"同一个 agent 自我评估"，不是
  另开分类调用。
- R3（ask-user 深度）：**Approach A，真正的结构化暂停/续传**。启用 SDK 内置
  `AskUserQuestion` 工具 + `onUserDialog` 回调，新增 `waiting_for_input` run 状态 +
  `sdk_session_id` 字段，通过 `resume: sessionId` 续接同一 session 回答，而不是简单在
  回调里阻塞等待（会议 worker concurrency=1 卡死其他项目的 run）。

**Consequences**:
- R2：预算参数（`AGENT_MAX_TURNS`/`AGENT_RUN_TIMEOUT_MS`）不能再是编译期固定常量，需要
  按 agent 自我分类的结果动态决定这次 run 允许多少步/多久——需要设计一个"分类结果如何
  传导到预算"的具体机制（见 design.md）。
- R3：需要一次 drizzle migration（新枚举值 + 新列）、一个新 API 路由、workbench 一个新
  的问答 UI、以及"resume 一个已存在 session"的实现——工作量明显大于文字约定方案，但换
  来真正的结构化选项 UI + 同一 session 续接（不丢中间推理状态）。

## Requirements

### R1: NewAPI/GPT provider（本地可切换）

- 新增 `ModelProvider` 字面量（如 `"newapi"`），走与 DeepSeek 完全相同的 `ANTHROPIC_BASE_URL`/`ANTHROPIC_AUTH_TOKEN` 模式。
- 新增环境变量：`NEWAPI_BASE_URL`（默认 `https://ai-hub.best`）、`NEWAPI_API_KEY`、`NEWAPI_MODEL`（默认 `gpt-5.4`，用户已实测通过 tool_use）。
- `packages/queue/src/modelDefaults.ts` 增加对应默认模型解析分支。
- 用户能在本地 `.env` 里把 `MODEL_PROVIDER=newapi` 切过去，跑一次真实的 agent run（比如"做个 todo app"）验证端到端可用，而不只是单轮探测。
- 明确标注为实验性 provider（`research/newapi-provider.md` 里列出的未验证项：多轮工具调用、并行工具调用、prompt caching、流式事件),不承诺生产级稳定性。

### R2: Spec-kit 式 specify → plan → execute 流程（同一 run 内自我判断触发)

- 不引入 spec-kit 的 Python CLI/git 分支机制；用现有 5 个沙箱工具复刻其方法论。
- Agent 在每次 run 的第一步先自我评估这次用户请求的复杂度（借鉴 Trellis brainstorm
  skill 的 Trivial/Simple/Moderate/Complex 分档)，Trivial/Simple 直接写代码，
  Moderate/Complex 先写 `SPEC.md`/`PLAN.md`/`TASKS.md` 再执行。
- 预算参数需要按分类结果动态调整（具体机制见 design.md），而不是固定常量。
- 产出的 spec/plan/tasks 文件写在项目目录内（复用现有 `write_file` 工具），因此自动被现有快照机制捕获,在 workbench 的 Code 面板里可见,不需要新增查看器。

### R3: Ask-user 支持（Approach A：结构化暂停/续传）

- 启用 SDK 内置 `AskUserQuestion` 工具（仅此一个内置工具，其余内置工具继续保持关闭）。
- `onUserDialog` 回调收到问题后：持久化为新 `run_events` 类型、`agent_runs.status`
  置为新状态 `waiting_for_input`、保存 SDK 的可续传 `session_id`，然后让本次 run 结束
  （不阻塞 worker）。
- 新增一个 API 路由供用户提交答案，提交后入队一个新的 `resume: sessionId` run，
  `onUserDialog` 在该 run 的 `initialize` 阶段直接用已存的答案应答，agent 继续同一个
  session（不丢之前的推理/文件状态）。
- `waiting_for_input` 状态下的等待时间不计入 `AGENT_RUN_TIMEOUT_MS`。

## Acceptance Criteria

- [ ] `.env` 里设置 `MODEL_PROVIDER=newapi` 后,本地 `pnpm dev:all` 能跑通一次完整 agent run（新建项目 + 生成代码 + 预览可用),使用的是 ai-hub.best 网关而非 Anthropic/DeepSeek。
- [ ] 新 provider 的凭证解析遵循与 DeepSeek 相同的"清空其他 provider 残留凭证"规则（`resolveProviderEnv` 现有约定)。
- [ ] Spec-kit 式流程按 Open Questions 确定的触发范围生效,产出的 spec/plan/tasks 文件在 workbench Code 面板可见。
- [ ] Ask-user 按 Open Questions 确定的方案落地，且经过至少一次真实 run 验证（agent 真的调用了 `AskUserQuestion` 并且用户能在 UI 里看到/回答)。
- [ ] 三项改动都不破坏现有 anthropic/deepseek provider 的既有行为、既有的 todo/坦克大战项目的正常发布流程。

## Definition of Done (team quality bar)

- 相关单元/集成测试补充（如 `resolveProviderEnv` 的新分支、新 run status 的状态机测试)。
- Lint / typecheck 通过。
- 若涉及数据库 schema 变更（R3 若选 Approach A),补充 drizzle migration 并在 `.trellis/spec` 里记录约定（沿用现有 `sandbox_lifecycle`/`e2b-operations.md` 的记录风格)。
- 若行为变化影响现有系统提示/预算假设，更新相关代码注释和 spec 文档。

## Out of Scope

- 不引入 spec-kit 的 Python CLI、`uv`、git 分支机制本身。
- 不新增除 `AskUserQuestion` 以外的其他 SDK 内置工具（`Bash`/`Read`/`Write` 等仍然保持关闭，因为真实文件系统在远程沙箱而非 worker 主机)。
- 不承诺 NewAPI 网关的生产级 SLA/稳定性（仅作为本地可选 provider)。
- 不处理"多个用户同时都在等 ask-user 回答"的公平调度/优先级问题（当前 worker concurrency=1 是既有限制，不在本次任务范围内解决)。

## Research References

- [`research/newapi-provider.md`](research/newapi-provider.md) — ai-hub.best 网关实测：GPT 模型走 Anthropic 协议可行，Claude 模型该 token 无渠道。
- [`research/spec-kit.md`](research/spec-kit.md) — spec-kit 原生工具链与本产品沙箱架构不兼容的具体原因，及方法论复刻方案。
- [`research/ask-user-sdk.md`](research/ask-user-sdk.md) — SDK 内置 `AskUserQuestion` 工具的完整机制，以及为什么必须走"挂起+resume"而非"阻塞等待"。
