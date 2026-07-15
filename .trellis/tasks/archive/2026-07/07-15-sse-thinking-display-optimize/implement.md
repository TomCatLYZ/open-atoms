# implement.md — SSE 流式思考展示优化

## Implementation Checklist

### M0 — 测试基建（前置，其余里程碑依赖它）
- [ ] 安装 `vitest`、`@testing-library/react`、`@testing-library/jest-dom`、`jsdom`（devDependencies）
- [ ] 新增 `vitest.config.ts`（apps/web 或 repo 根，视 monorepo 结构而定），配置 jsdom 环境 + 路径别名与 `tsconfig` 对齐
- [ ] 根 `package.json` / `apps/web/package.json` 增加 `test` script
- [ ] 跑一个最小 smoke test（如 `1+1`）验证配置本身工作

### M1 — 共享查询 helper 抽取（风险最高，先做，先验证）
- [ ] 新增 `apps/web/src/lib/run-events.ts`，导出 `getRunEvents(runId: string, afterSeq?: number): Promise<RunEventMessage[]>`，把 `apps/web/src/app/api/runs/[runId]/events/route.ts` 里的本地闭包 `loadEventsAfter` 逐字迁移进去（同样的 `and(eq(runId), gt(seq))` + `orderBy asc(seq)` 查询，`afterSeq` 缺省时不加 `gt` 条件，即取全部）
- [ ] 改造 SSE route，改为调用 `getRunEvents(runId, lastSeq)`，删除本地闭包
- [ ] **回归验证（review gate）**：手动触发一次长任务，中途刷新页面，确认能继续通过 SSE 接收后续事件（现有断线重连行为零回归）——这一步过了再继续下面的里程碑

### M2 — 事件分组纯函数
- [ ] 新增 `apps/web/src/modules/workbench/lib/group-run-events.ts`：实现 `groupRunEvents(events: RunEventMessage[]): RunStep[]`（见 design.md §3 的类型与 FIFO 配对算法）
- [ ] 实现前先读一遍 `apps/worker/src/processRun.ts`，确认同一 run 内工具调用是顺序执行（不会同时存在多个未返回结果的 `tool_use`）——如果发现并发场景，配对算法要调整为按工具名分桶
- [ ] 新增 `apps/web/src/modules/workbench/lib/group-run-events.test.ts`：覆盖场景 —— 纯 thought 序列、tool_use+tool_result 配对、tool_use 无结果（进行中态）、error 事件、`thinking:true` 标志透传、混合序列

### M3 — 展示组件
- [ ] 新增 `apps/web/src/modules/workbench/lib/tool-metadata.ts`：`read_file/write_file/list_directory/run_command/expose_port` 的图标（lucide-react）+ 中文标签映射，未知工具名兜底为通用样式
- [ ] `npx shadcn add collapsible`（生成 `components/ui/collapsible.tsx`，基于 `@radix-ui/react-collapsible`）
- [ ] 新增 `apps/web/src/modules/workbench/components/markdown-text.tsx`（react-markdown + remark-gfm 包装，`thinking` prop 控制弱化样式）
- [ ] 新增 `apps/web/src/modules/workbench/components/tool-call-card.tsx`：图标+标签+摘要，点击展开完整 `input`/`summary`，`isError` 态用破坏性配色
- [ ] 新增 `apps/web/src/modules/workbench/components/run-step-item.tsx`：按 `RunStep.kind` 分发到 markdown / tool-call-card / error 高亮三种渲染
- [ ] 新增 `apps/web/src/modules/workbench/components/run-step-timeline.tsx`：Collapsible 外壳 + "已处理 N 步" 摘要行 + 竖向时间线（圆点+虚线连接，CSS 实现）+ 逐个渲染 `run-step-item`；`defaultOpen` 由调用方传入（进行中 true / 历史 false）
- [ ] 新增组件的渲染测试（`tool-call-card.test.tsx` 或 `run-step-timeline.test.tsx`）：验证展开/收起交互、工具名到图标标签的映射正确性

### M4 — 接入当前流式 run
- [ ] `chat-panel.tsx`：用 `groupRunEvents(events)` 生成 steps，传给 `<RunStepTimeline steps={...} status={run?.status} defaultOpen={active} />`，替换掉现有 `eventLabel` 平铺渲染（`eventLabel` 函数可整体删除）
- [ ] 新增 `apps/web/src/modules/workbench/hooks/use-stick-to-bottom.ts`（design.md §5），接入 `chat-panel.tsx` 的滚动容器，渲染"回到底部"浮动按钮

### M5 — 消息列表带 run 关联信息
- [ ] `apps/web/src/lib/workbench.ts` 的 `listMessagesForProject()`：改为 LEFT JOIN `agent_runs`（`trigger_message_id = messages.id`），返回值增加可选 `runId`/`runStatus`
- [ ] `apps/web/src/modules/workbench/types.ts`：`Message` 类型同步增加 `runId?: string`、`runStatus?: AgentRunStatus`
- [ ] 确认 `GET /api/projects/[slug]/messages` 现有消费方不因新增字段报错（TS 结构性类型，新增可选字段应天然兼容）

### M6 — 历史消息懒加载步骤轨迹
- [ ] 新增 `apps/web/src/app/api/messages/[id]/run-events/route.ts`（design.md §4 契约：按 `trigger_message_id` 查 run，再 `getRunEvents(run.id)` 取全部事件，无 run 时返回 `run: null, events: []`）
- [ ] 新增 `apps/web/src/modules/workbench/hooks/use-message-run-steps.ts`：懒加载 + 按 messageId 缓存，避免重复请求
- [ ] `chat-panel.tsx`：历史消息若有 `runId` 则渲染 `<RunStepTimeline defaultOpen={false} .../>`，展开时触发懒加载 hook；当前流式 run 的展示逻辑（M4）保持不变、不与历史路径混用

### M7 — 代码查看语法高亮
- [ ] 安装 `shiki`
- [ ] 新增 `apps/web/src/modules/workbench/components/code-viewer.tsx`（design.md §6：按扩展名映射语言、动态 import、加载中/失败兜底为纯 `<pre>`）
- [ ] `workbench-view.tsx`：文件内容渲染改用 `<CodeViewer />`

### 收尾
- [ ] 全量跑 `pnpm lint`、`pnpm typecheck`、`pnpm test`（或对应包管理器命令，以仓库实际脚本名为准）
- [ ] 对照 prd.md 的 Acceptance Criteria 逐条手动验证（尤其是断线重连、历史消息懒加载、自动滚动三项无法完全靠单测覆盖的场景）
- [ ] `/trellis:update-spec` 视情况记录本次新增的组件/API 约定（如工具图标映射表、RunStep 类型）到 spec，供后续任务复用

## Validation

- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`（Vitest，本任务新增）
- 手动：断线重连回归 / 历史消息懒加载展开 / 自动滚动 pin-unpin 行为（三者暂不适合自动化测试，需人工过一遍）

## Review Gates

- M1 完成后必须先做断线重连回归验证，通过后才能继续 M2 及之后的里程碑（避免在有缺陷的共享 helper 之上继续搭建）
- 全部里程碑完成后，对照 prd.md Acceptance Criteria 做一次完整走查，再进入 Trellis Phase 3（Finish）

## Rollback

- 无 DB migration、无 feature flag；改动集中在展示层组件 + 一个新增只读 API + 消息列表响应的非破坏性字段增量
- 出问题直接 `git revert` 对应 commit 即可，不影响既有数据
