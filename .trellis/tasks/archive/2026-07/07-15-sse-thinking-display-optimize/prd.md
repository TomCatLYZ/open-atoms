# SSE 流式思考展示优化

## Goal

优化 workbench 聊天面板中 Agent 运行时的 SSE 流式事件展示体验，从当前的“纯文本平铺日志”升级为可折叠的步骤时间线 + 结构化工具调用卡片，并为代码查看视图加上语法高亮，同时修复长流式输出时的自动滚动体验。参考对象：atoms.dev 生产环境聊天界面（Alex 智能体）中的“已处理 N 步”折叠时间线组件。

## Background / Known Context

- 通过 Chrome DevTools 实地查看 atoms.dev（`https://atoms.dev/chat/...`）观察到的参考实现：
  - 折叠态一行摘要「✓ 已处理 N 步」+ caret 图标，点击展开/收起。
  - 展开态是竖向时间线：每步一个圆点 + 虚线连接下一步；每步文字是 markdown 渲染的简短“心里话”。
  - 工具调用（如“访问网页”“在网页中滚动”）渲染为独立卡片：图标 + 动作名 + 次要信息（如 URL）。
  - 流式过程中头像旁有状态文案（“Alex 正在思考” → “Alex 正在工作”），随最新步骤持续追加。
- 本仓库当前实现（`apps/web/src/modules/workbench/`）：
  - `components/chat-panel.tsx:17-37` `eventLabel()` 把每条 SSE 事件转成纯文本：`thought` 原样显示，`tool_use` 显示 `"→ name(args json)"`，`tool_result` 显示 `"✓/✗ name: summary"`，`error` 显示 `"! message"`。
  - `components/chat-panel.tsx:77-94`：所有事件平铺渲染在一个 `bg-muted/50` 容器里，一行一条，无分组、无折叠、无步骤计数、无图标 chip、无自动滚动逻辑。
  - `hooks/use-workbench.ts:64-110`：`connectToRun()` 用原生 `EventSource` 连接 `/api/runs/${runId}/events`，`onmessage` 解析 JSON `RunEventMessage` 并 append 到 `events` state；`type === "done"` 时关闭连接并刷新消息历史。
  - `hooks/use-workbench.ts:112-119`：页面加载时若 `initialRun.status` 是 `queued`/`running`，会自动重连到进行中的 run。
  - 服务端 SSE 端点（`apps/web/src/app/api/runs/[runId]/events/route.ts`）：`ReadableStream` + Postgres 历史事件补发 + Redis pub/sub 广播，带 `id:` 序号支持 `Last-Event-ID` 断线重连——底层管道已经扎实，本任务只涉及**展示层**。
  - 代码查看：`components/workbench-view.tsx` 的 `"preview" | "code"` 纯按钮 tab 切换；文件内容用 `<pre>` 渲染，无语法高亮，无成熟文件树组件（待 Explore agent 确认细节）。
  - 样式：标准 shadcn/Tailwind v4 oklch 主题（`globals.css`），无自定义时间线/chip token。

## Confirmed Technical Facts (from repo research)

- `RunEventType`（`packages/shared/src/types.ts:17-22`）严格只有 5 种：`thought | tool_use | tool_result | error | done`，没有 `plan`/`todo` 等其他类型。
- Payload 形状（`payload` 类型是 `Record<string, unknown>`，无判别联合，前端需自行按 `type` 收窄）：
  - `thought`: `{ text: string; thinking?: true }` —— `thinking` 标志区分 SDK 的“思考块”和普通助手文本块，两者目前都emit为 `thought`（这对分组/展示样式有意义：可以把 `thinking:true` 的渲染得更弱化）。
  - `tool_use`: `{ name: string; input: Record<string, unknown> }`。
  - `tool_result`: `{ name: string; isError: boolean; summary: string }`（summary 最长 8000 字符截断，见 `apps/worker/src/tools.ts:31` `OUTPUT_TRUNCATE_LIMIT`）。
  - `error`: `{ message: string; stderr?: string }`。
  - `done`: `{ status: "done" | "failed"; summary?: string }`。
- **工具名穷举**（`apps/worker/src/tools.ts:227-229`，注册在 MCP server `sandbox` 下）：`read_file`、`write_file`、`list_directory`、`run_command`、`expose_port`（`EXPOSE_PORT_TOOL_NAME`）。只有这 5 个 —— 这是一个纯代码执行 Agent，不是 atoms.dev 参考实现里那种带“访问网页/滚动”的浏览器操作 Agent，工具卡片的图标/文案要按这 5 个工具单独设计，不能照搬参考站的“访问网页”类工具。
- 已有依赖（`apps/web/package.json`）：
  - Markdown 渲染库：无。
  - 语法高亮库：无。
  - Accordion/Collapsible 原语：无（`components/ui/` 现有 button/card/dialog/dropdown-menu/input/label/separator/skeleton，没有 accordion/collapsible）。
  - 图标库：`lucide-react`（已在用，如 `workbench-view.tsx:4` 的 `FileIcon`/`FolderIcon`）。
  - 动画库：无 JS 动画库，只有 `tw-animate-css`（纯 CSS 工具类）。
- `workbench-view.tsx` 现状：`"preview" | "code"` 手写 tab（非 shadcn Tabs），文件列表是**平铺列表**（按路径深度用 inline padding 模拟缩进，非真正可展开的树），文件内容用 `<pre className="whitespace-pre-wrap text-xs">` 纯文本渲染，无行号、无高亮。
- **测试基建：仓库里完全没有配置测试框架**（无 vitest/jest 配置，无 `*.test.tsx`，根 `package.json` 没有 `test` 脚本，只有 `lint`/`typecheck`/`e2e`(`tsx scripts/e2e.ts`)）。这会影响 Definition of Done 里“测试”这一条怎么落地，需要用户决策。

## Confirmed: 历史步骤持久化现状（好消息：数据已全部具备，无需改 schema）

- `run_events` 表（`packages/db/src/schema.ts:152-169`）已经落库全部事件，唯一复合索引 `(run_id, seq)` 天然支持“查某个 run 的全部事件”。
- `agent_runs` 表（`schema.ts:111-150`）已有 `trigger_message_id` 外键指向 `messages.id` —— run 到 message 是已知的、可查询的单向关联。
- `messages` 表（`schema.ts:90-109`）本身没有 `runId` 列，需要通过 `agent_runs.trigger_message_id = messages.id` 做 join 才能拿到某条消息对应的 run。
- `loadEventsAfter`（`apps/web/src/app/api/runs/[runId]/events/route.ts:112-124`）目前是 SSE 路由内部的本地闭包（未导出/未共享），查询逻辑是 `runId + seq` 过滤 + `seq` 升序；改造成“取全部事件”只需把 `seq` 参数传 `-1`/`0`，逻辑本身可复用，但需要抽成共享 helper。
- `GET /api/projects/[slug]/messages`（`listMessagesForProject`，`apps/web/src/lib/workbench.ts:5-11`）目前只返回裸 `Message` 行，不带任何 run/event 信息。

**结论**：不需要新表/新列/DB migration。只需要：
1. 把 `loadEventsAfter` 的查询逻辑抽成共享 helper（如 `packages/db` 或 `apps/web/src/lib/`），支持“按 runId 取全部事件”。
2. 新增一个只读 API（如 `GET /api/messages/[id]/run-events`，或在 `agent_runs` 上按 `trigger_message_id` join），前端在展开某条历史消息的步骤时间线时按需拉取（懒加载，避免消息列表首屏一次性拉全部历史事件拖慢加载）。

## Requirements

- [ ] 引入 Vitest + React Testing Library 作为本仓库首个前端单测基建（配置 + 至少覆盖新增的步骤分组逻辑与关键组件渲染），本任务顺带搭建，供后续任务复用。
- [ ] 单个 run 内的事件流分组规则：每条 `thought` 独立成一步；`tool_use` 与其对应的 `tool_result` 合并为一步（无 `tool_result` 时展示为“进行中”态）；`error` 单独成一步并高亮显示。整个 run 用一个可折叠容器包裹，标题显示“已处理 N 步”（N = 分组后的步骤数）。
- [ ] 代码查看视图（`workbench-view.tsx`）引入 Shiki 做语法高亮，按需动态加载语言/主题，避免拖慢首屏。
- [ ] 聊天面板默认自动滚动跟随底部；检测到用户主动向上滚动时暂停自动跟随，并显示“回到底部”浮动按钮；点击按钮或用户手动滚回底部附近时恢复自动跟随。
- [ ] 步骤时间线默认折叠态：进行中的 run 默认展开，已完成的历史 run 默认折叠。
- [ ] 每条历史消息的步骤轨迹需要永久可查看（不仅限于当前流式 run）：新增一个只读 API 按 `trigger_message_id` 关联查询 `agent_runs` + `run_events`（懒加载，用户点开某条历史消息的折叠摘要时才拉取），复用/抽取现有 `loadEventsAfter` 查询逻辑，不新增表/列，不改 DB schema。
- [ ] `tool_use`/`tool_result` 渲染为结构化卡片（图标 + 工具中文名 + 关键参数摘要），而非纯文本 `"→ name(args json)"`。5 个工具的图标/文案映射（按 `payload.name` 精确匹配，非枚举则兜底为通用"工具调用"样式）：
  - `read_file` → 文件图标 + "读取文件" + 路径
  - `write_file` → 文件图标（写入态）+ "写入文件" + 路径
  - `list_directory` → 文件夹图标 + "查看目录" + 路径
  - `run_command` → 终端图标 + "执行命令" + 命令原文
  - `expose_port` → 链接/地球图标 + "暴露端口" + 端口号/URL
  卡片默认只显示摘要，点击可展开查看完整 `input`/`summary`（`tool_result.summary` 已截断至 8000 字符，前端展开时原样显示，不再二次截断）。`tool_result.isError === true` 时卡片用醒目的错误配色（复用 `error` 事件的视觉语言）。
- [ ] `thought` 文本用 Markdown 渲染（引入 `react-markdown` + `remark-gfm`，这是生态里的标准搭配，无需额外调研）；`payload.thinking === true` 的思考块用比普通回复文本更弱化的样式（更小字号/更低对比度前景色），呼应参考站对"心里话"的降噪处理。
- [ ] `error` 事件单独成一步，用破坏性/警示配色（如 `text-destructive` 或等价的 shadcn 语义色）高亮，明显区别于普通步骤。

## Acceptance Criteria

- [ ] 发起一次新对话，流式输出过程中能看到"已处理 N 步"的可折叠时间线，N 随分组后的步骤实时增加；展开态是竖向时间线（圆点+连接线），每步是 markdown 渲染的简短文本。
- [ ] `tool_use`/`tool_result` 显示为带图标的结构化卡片（而非纯文本 `"→ name(...)"`），点击可展开完整参数/结果；`isError: true` 时卡片有明显的错误态视觉。
- [ ] 触发一次工具报错（如 `run_command` 执行失败），能看到 `error` 事件单独成一步并有警示配色。
- [ ] 进行中的 run 默认展开时间线；发送新消息后，历史消息的时间线默认折叠，点击摘要行可展开，展开时懒加载该消息对应 run 的完整事件（通过新只读 API），刷新页面后依然可查看。
- [ ] 长流式输出（步骤足够多导致内容超出可视区域）时：正常跟随滚动到底部；手动向上滚动后自动跟随暂停，出现"回到底部"按钮；点击按钮恢复吸底跟随。
- [ ] 打开代码查看 tab 选中一个文件，内容有语法高亮（至少覆盖 TS/TSX/JSON/Markdown 等本仓库常见文件类型），无高亮语言的文件优雅降级为纯文本，不报错。
- [ ] `pnpm lint` / `pnpm typecheck` 通过；新增的 Vitest 单测（步骤分组函数 + 至少一个组件渲染测试）通过。
- [ ] 手动验证：现有的断线重连（刷新页面时进行中的 run 能继续接收事件）行为不受影响。

## Definition of Done (team quality bar)

- Tests added/updated (unit/integration where appropriate)
- Lint / typecheck / CI green
- Docs/notes updated if behavior changes
- Rollout/rollback considered if risky

## Out of Scope (explicit)

- 不改动实时 SSE 传输机制本身（EventSource 连接方式、Redis pub/sub 广播、断线重连时的 `Last-Event-ID` 逻辑）——这部分继续工作正常；本任务只新增“历史只读查询”路径，不改变实时流的产生/广播方式。
- 不引入完整 Monaco Editor（超出本任务范围，属于更大的“可编辑代码”功能）。
- 不改动 atoms.dev 本身（仅作为参考，不涉及对方代码）。

## Research References

- 本任务的调研是仓库内代码探索（数据模型/现有实现/依赖现状），已直接整理进上方 `Confirmed Technical Facts` / `Confirmed: 历史步骤持久化现状` 两节，未产生独立的 research/*.md 文件。
- 外部参考：atoms.dev 生产环境聊天界面（通过 Chrome DevTools 现场查看，非文档链接）。
