# design.md — SSE 流式思考展示优化

## 1. 总体思路

不改变事件的产生/传输方式（EventSource + Redis pub/sub + Postgres 落库保持不变），只改：
1. **展示层**：把 `chat-panel.tsx` 里平铺的事件列表，改造成"分组步骤 + 可折叠时间线 + 结构化工具卡片"。
2. **只读历史读取层**：新增一个按 `message → run → events` 的只读查询路径，让历史消息也能懒加载查看步骤轨迹。
3. **代码查看层**：给 `workbench-view.tsx` 的文件内容渲染加 Shiki 语法高亮。

三者相互独立，可以分别实现、分别验证，互不阻塞。

## 2. 数据流与组件拆分

```
apps/web/src/modules/workbench/
├── lib/
│   ├── group-run-events.ts        [新增] 纯函数：RunEventMessage[] -> RunStep[]
│   └── tool-metadata.ts           [新增] 工具名 -> { icon, label } 映射表
├── components/
│   ├── chat-panel.tsx             [改造] 用 RunStepTimeline 替换现有的平铺事件渲染；接入自动滚动 hook
│   ├── run-step-timeline.tsx      [新增] "已处理 N 步" 折叠容器 + 竖向时间线外壳
│   ├── run-step-item.tsx          [新增] 单步渲染：thought(markdown) / tool(卡片) / error(高亮)
│   ├── tool-call-card.tsx         [新增] 工具调用卡片，可展开完整 input/summary
│   ├── markdown-text.tsx          [新增] react-markdown 包装（remark-gfm），供 thought 文本使用
│   ├── code-viewer.tsx            [新增] Shiki 高亮渲染，替换 workbench-view.tsx 里的 <pre>
│   └── workbench-view.tsx         [改造] 文件内容渲染改用 <CodeViewer />
├── hooks/
│   ├── use-workbench.ts           [改造] 保留现有 EventSource 逻辑不变；新增 events -> steps 的 selector
│   ├── use-stick-to-bottom.ts     [新增] 自动滚动/回到底部逻辑，供 chat-panel 使用
│   └── use-message-run-steps.ts   [新增] 历史消息步骤懒加载 hook：按需 GET /api/messages/[id]/run-events
└── types.ts                       [改造] Message 类型增加可选 runId/runStatus 字段

apps/web/src/lib/
└── run-events.ts                  [新增] 抽取共享查询 helper：getRunEvents(runId, afterSeq?)（从 SSE route 的
                                     本地闭包 loadEventsAfter 提炼而来，两处共用同一实现）

apps/web/src/app/api/
├── runs/[runId]/events/route.ts   [改造] 改为调用共享的 getRunEvents()，行为不变（reconnect 场景零回归）
└── messages/[id]/run-events/route.ts  [新增] GET：按 trigger_message_id 查 agent_runs，再取全部 run_events

apps/web/src/lib/workbench.ts
└── listMessagesForProject()       [改造] LEFT JOIN agent_runs ON trigger_message_id，
                                     消息列表响应增加 runId/runStatus（不带 events，保持轻量）
```

## 3. 关键类型

```ts
// lib/group-run-events.ts
type RunStep =
  | { kind: "thought"; seq: number; text: string; thinking: boolean }
  | {
      kind: "tool";
      seq: number;           // 用 tool_use 的 seq 做 key
      name: string;
      input: Record<string, unknown>;
      result: { isError: boolean; summary: string } | undefined; // undefined = 进行中
    }
  | { kind: "error"; seq: number; message: string; stderr?: string };

function groupRunEvents(events: RunEventMessage[]): RunStep[]
```

分组算法：按 `seq` 升序遍历；`thought` 直接生成一个 `thought` step；`tool_use` 生成一个 `result: undefined` 的 `tool` step 并推入"待配对"队列；`tool_result` 从队列**头部**弹出最早一个未配对的 `tool` step 并写入 `result`（FIFO 配对，因为 payload 没有调用 id，只能靠顺序关联）；`error`/`done` 各自处理（`done` 不生成 step，只影响外层容器的整体状态）。

**风险与验证点**：FIFO 配对的前提是"同一个 run 内工具调用是顺序执行的，不会并发出现多个未返回结果的 tool_use"。需要在实现阶段读一遍 `apps/worker/src/processRun.ts` 确认这一点；如果发现存在并发工具调用（不太可能，但需验证），配对逻辑要改成按 name 分桶而不是全局 FIFO。

## 4. API 契约

### `GET /api/messages/[id]/run-events`

```jsonc
// 200
{
  "success": true,
  "run": { "id": "...", "status": "done" | "failed" | "running" | "queued" } | null,
  "events": RunEventMessage[]   // run 为 null 时是 []
}
```

- 查询：`agent_runs` where `trigger_message_id = :id` → 取到 run 后调用共享 `getRunEvents(run.id)`（`afterSeq` 不传，取全部）。
- 找不到对应 run（如纯用户消息，或消息本身就是这次请求还没创建 run）时返回 `run: null`，前端据此不渲染折叠摘要行。
- 懒加载：前端只在用户第一次点开某条历史消息的折叠摘要时才发起这个请求，并缓存结果（同一条消息不重复请求）。

### `GET /api/projects/[slug]/messages`（改造，非破坏性）

响应里每条 message 增加两个可选字段：`runId?: string`、`runStatus?: AgentRunStatus`（通过 join `agent_runs.trigger_message_id` 得到）。旧字段不变，前端消费方按需读取新字段即可，无需迁移。

## 5. 自动滚动设计（`use-stick-to-bottom.ts`）

```ts
function useStickToBottom(containerRef: RefObject<HTMLElement>, deps: unknown[]) {
  // 返回 { isPinned, scrollToBottom }
}
```

- 维护 `isPinned` state，默认 `true`。
- 监听容器 `scroll` 事件：若 `scrollHeight - scrollTop - clientHeight > THRESHOLD`（如 80px），说明用户已远离底部 → `isPinned = false`；若回到阈值内 → `isPinned = true`。
- `deps`（通常是 `events.length` / 最新 step 内容）变化时的 effect：仅当 `isPinned === true` 时才 `scrollTo({ top: scrollHeight })`。
- `isPinned === false` 时在聊天面板底部渲染一个浮动"回到底部"按钮，onClick 调用 `scrollToBottom()` 并把 `isPinned` 设回 `true`。
- 不需要区分"程序触发的 scroll 事件"和"用户触发的"：因为程序滚动的目标就是底部，滚动后计算出的 distance-from-bottom ≈ 0，不会误判成"用户上滚"。

## 6. Shiki 集成设计（`code-viewer.tsx`）

- 依赖：新增 `shiki`（v1+，纯 JS 引擎，无 WASM 依赖）。
- 客户端按需高亮：`code-viewer.tsx` 内部：
  1. 根据文件扩展名映射语言（如 `.ts/.tsx` → `typescript`/`tsx`，`.json` → `json`，`.md` → `markdown`，未知类型 → `plaintext`）。
  2. 用 `useEffect` + 动态 `import("shiki").then(({ codeToHtml }) => ...)`，异步生成高亮后的 HTML，`useState` 存储；加载完成前展示原有的纯 `<pre>` 兜底，避免布局跳动。
  3. 高亮结果用 `dangerouslySetInnerHTML` 挂载（Shiki 官方推荐用法，输出是它自己生成的安全 HTML，非用户输入拼接，无 XSS 风险）。
  4. 主题固定用一个（如 `github-light`/`github-dark`，具体跟随现有 Tailwind 明暗模式，若仓库当前只有单一主题则先只接一个）。
  5. 语言包按需动态加载（Shiki 的 fine-grained bundle 支持这样做），不在首屏一次性引入所有语言 grammar。
- 失败兜底：`codeToHtml` 抛错或语言不支持时，直接渲染原来的纯文本 `<pre>`，不阻塞整个页面。

## 7. 兼容性与回滚

- 所有改动是新增/替换展示层代码 + 一个新的只读 API + 一次非破坏性的响应字段增量，**不涉及 DB schema 迁移**。
- SSE 路由的行为通过共享 helper 保持不变（相同查询逻辑），断线重连场景需要在实现完成后手动回归验证一次（已写入 PRD Acceptance Criteria）。
- 风险最高的点是 `getRunEvents` 抽取过程中如果引入行为差异，会影响现有的断线重连——缓解方式：抽取时保持函数签名/查询条件逐字迁移，抽取后跑一次手动重连验证。
- 回滚方式：常规 `git revert`（无迁移、无 feature flag，属于纯前端可回退改动 + 一个新增只读 API，删除即可，不影响老数据）。

## 8. 明确的技术选型（供 implement.md 引用）

| 决策点 | 选择 | 理由 |
|---|---|---|
| 测试框架 | Vitest + @testing-library/react + jsdom | 仓库首次引入，Vitest 与 Next.js/Vite 生态契合度高，配置成本低 |
| Markdown 渲染 | react-markdown + remark-gfm | 生态标准搭配，SSR/CSR 均可用，按需最小样式（不额外引入 @tailwindcss/typography） |
| 语法高亮 | Shiki（动态 import，按需加载语言） | 已在前置讨论中确定（见 prd.md 决策记录） |
| 折叠容器 | shadcn/ui Collapsible（实测本仓库 shadcn 配置基于 `@base-ui/react` 而非 Radix，`npx shadcn add collapsible` 生成的是 Base UI 版本，与 dialog/dropdown-menu 风格一致；`data-open`/`data-closed` 用于 CSS 驱动的展开态样式） | 与既有组件保持同一套 UI 原语，体积小 |
| 图标 | 复用已装的 lucide-react | 无需新依赖 |
| 动画 | 纯 CSS（Radix data-state + tw-animate-css） | 无需引入 framer-motion |
