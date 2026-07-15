# 执行计划:AI 应用生成平台 MVP

依赖顺序执行;每个里程碑末尾有验证命令,通过后再进入下一步。

## Implementation Checklist

### M1 骨架与数据层
- [ ] pnpm monorepo 初始化(apps/web, apps/worker, packages/{db,sandbox,shared}, templates/vite-react)
- [ ] Next.js + Tailwind + shadcn/ui 脚手架;基础布局(登录页/项目列表/工作台三栏)
- [ ] packages/db:Drizzle schema(projects/messages/agent_runs/run_events/deployments)+ 迁移
- [ ] 认证接入:Supabase Auth(@supabase/ssr,邮箱+密码起步)
- [ ] 项目 CRUD API + 项目列表页(slug 生成与唯一性)

### M2 沙箱适配层
- [x] packages/sandbox:基于 E2B SDK 封装 create/resume/exec/readFile/writeFile/exposePort/destroy
- [x] 沙箱模板:node20 + pnpm + 预装模板依赖(加速冷启动)
- [x] 快照持久化:打包上传/下载解包 项目 tarball ↔ 对象存储
- [x] 冒烟脚本:创建沙箱 → 解包模板 → pnpm dev → 拿到预览 URL → 销毁

**M2 完成记录(2026-07-14/15)**:
- 已用 `Template()` JS API(非 Dockerfile + E2B CLI)远程构建自定义模板
  `atoms-vite-react-node20-pnpm`(node20 + 全局 pnpm@10.34.5 + 预热
  `templates/vite-react` 依赖到 pnpm store),构建脚本:
  `pnpm --filter @atoms/sandbox build-template`。
- 冒烟脚本 `pnpm --filter @atoms/sandbox smoke` 已跑通核心链路(创建沙箱 →
  seed 模板 → pnpm install → pnpm dev → 预览 URL 200 可访问 → 销毁),真实
  调用过 E2B API 验证通过。
- 顺带修了 `templates/vite-react/vite.config.ts`:Vite 默认 host 校验会把
  E2B 代理转发的动态 Host header 拒绝为 403,加了
  `server.allowedHosts: true`(沙箱本身已是隔离边界,可安全放开)。
- **已解决(2026-07-15,check agent)**:`snapshots`(私有)与 `deployments`
  (公开)两个 Supabase Storage bucket 已在控制台创建完毕。重跑
  `pnpm --filter @atoms/sandbox smoke`,五个阶段(bucket 配置检查 → seed
  模板 → pnpm install → pnpm dev + 预览 URL → 快照 capture/restore 往返)
  全部 PASS,快照上传/下载链路端到端验证通过。冒烟脚本产生的
  `smoke-test-*` 测试快照对象已清理。
- **已修复(2026-07-15,check agent)**:重跑冒烟脚本时发现真实 bug ——
  `client.ts` 的 `writeFileToSandbox` 在向沙箱内**已存在**的路径写入时,
  `e2b` SDK 的 `files.write` 会稳定报错
  `500: error opening file: open <path>: permission denied`(用一次性调试
  脚本隔离复现:同一路径下 `files.write` 两次,首次 OK、第二次必错,
  `rm -f` 后再写又 OK;与 owner/权限位无关,uid/权限在两次写入前后完全
  相同)。`snapshot.ts` 的 `seedSandboxDirectory` / `restoreSnapshotIntoSandbox`
  都复用同一个固定的沙箱内 scratch 路径
  (`/tmp/atoms-snapshot.tar.gz`)写入 tarball,原本首次 seed 会成功,但
  同一沙箱内第二次写入(capture→restore 往返、或后续 M3 worker 在同一
  沙箱内重新 seed)必然会踩到这个坑。修复:新增
  `writeFileToSandboxOverwriting` 辅助函数,写入前先 `rm -f` 目标路径,
  `seedSandboxDirectory`/`restoreSnapshotIntoSandbox` 均改用它。顺带把
  `client.ts` 的 exec/read/write 都显式传入 `user: "user"`
  (`DEFAULT_SANDBOX_USER`,见 `config.ts`),避免依赖 SDK/envd 对
  “未指定 user” 的隐式解析(现象排查过程中怀疑过是这个隐式解析不一致导致,
  最终定位到真正原因是上面的“覆盖已存在文件”问题,但显式传 user 仍是更
  确定的做法,一并保留)。修复后重跑冒烟脚本,快照 capture+restore 往返
  稳定 PASS。
- pnpm 版本坑记录:corepack `prepare pnpm@X --activate` 在模板构建环境里
  不能可靠钉住版本(实测被重新解析成需要 Node>=22.13 的 pnpm 11.13,与
  node20 镜像冲突);改用 `npm install -g pnpm@10.34.5`(以 root 执行)可靠
  钉版本。`Template.copy()` 在目标目录不存在时会以 root 创建它,需先
  `makeDir(dest, { user: "user" })` 再 `copy`,否则后续以 user 身份
  `pnpm install` 会因目录属主是 root 而 EACCES。

### M3 Agent Worker
- [x] BullMQ 队列 + worker 进程骨架;run 状态机(queued→running→done/failed/cancelled)
- [x] Claude Agent SDK 集成:供应商配置层(anthropic/deepseek)、系统提示(模板约定 + base path 规则 + 自修复策略)
- [x] Agent 工具桥:文件读写/命令执行映射到沙箱;单 run 步数/超时硬限制
- [x] run_events 落库 + Redis pub/sub 事件发布;token/时长记账写 agent_runs

**M3 完成记录(2026-07-15)**:
- 包名/版本核实(未凭旧记忆猜测,curl 了 npm registry 与官方包 tarball 内的
  `sdk.d.ts` 现读):`@anthropic-ai/claude-agent-sdk@0.3.209`(peer deps
  `@anthropic-ai/sdk@>=0.93.0`、`@modelcontextprotocol/sdk@^1.29.0`、
  `zod@^4.0.0`,实装钉版本 `@anthropic-ai/sdk@0.111.0`、
  `@modelcontextprotocol/sdk@1.29.0`、`zod@4.4.3`)。`bullmq@5.80.2` +
  `ioredis`(显式钉到 `5.10.1` 以匹配 bullmq 自身内嵌的 ioredis 版本,否则
  `Queue`/`Worker` 的 `connection` 选项因两份 ioredis 类型不兼容而
  typecheck 失败)。
- 供应商配置层(`apps/worker/src/config.ts`):`MODEL_PROVIDER` 选
  anthropic/deepseek;deepseek 分支设
  `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic` +
  `ANTHROPIC_AUTH_TOKEN=$DEEPSEEK_API_KEY`(按 PRD 决定,不用
  `ANTHROPIC_API_KEY`,避开 CLI 对官方 key 格式的校验);`Options.env`
  会整体替换子进程环境(非 merge),故显式 `{...process.env}` 后再
  delete/覆盖三个 provider 相关变量。模型名直接传 Anthropic 风格 id(默认
  `claude-sonnet-4-5`,`MODEL_NAME` 可覆盖),不做名字转换 ——
  查过 DeepSeek 官方文档(api-docs.deepseek.com/guides/anthropic_api)确认
  `claude-opus*`→`deepseek-v4-pro`、`claude-haiku*`/`claude-sonnet*`→
  `deepseek-v4-flash` 由其服务端按前缀自动映射。
- Agent 工具桥(`apps/worker/src/tools.ts`):`createSdkMcpServer` + `tool()`
  注册 `read_file`/`write_file`/`list_directory`/`run_command` 四个
  沙箱桥接工具(映射到 `packages/sandbox` 的 exec/read/write/list),query
  时 `tools: []` 关掉全部内置工具(Bash/Read/Write/...)、
  `permissionMode: "bypassPermissions"` + `allowDangerouslySkipPermissions`
  跳过交互式权限确认(无人值守 worker,且仅有的工具已经是沙箱化的)。
  `run_command` 支持 `background: true` 供启动 `pnpm dev` 等长驻进程。
- 顺带修了 `packages/sandbox`(M2 遗留、M3 file-write 工具会高频踩到的同一
  个坑):`writeFileToSandbox`(`client.ts`)原来对已存在路径二次写入会报
  `500 permission denied`(M2 记录过的 bug),之前只在
  `snapshot.ts` 内部用一次性 `writeFileToSandboxOverwriting` 包装绕过;
  现在把“写入前 `rm -f`”直接内建到 `writeFileToSandbox` 本身(每个调用方
  都需要覆盖语义,没有理由让每个调用点各自记住这个坑),`snapshot.ts` 简化
  为直接调用。顺带给 `client.ts` 新增导出 `listSandboxDirectory`(包 `list_directory`
  工具用),`storage.ts` 新增导出 `deleteSnapshot`(冒烟测试清理用)。
- 系统提示(`apps/worker/src/systemPrompt.ts`)固定注入:项目
  slug/base path 约定(明确禁止改 `vite.config.ts` 的 `base`)、
  templates/vite-react 技术栈约定(Vite+React+Tailwind+React Router+
  Supabase client 骨架)、自修复策略(改动后必须用 `run_command` 验证
  build/dev,出错要读输出定位并修复,不能带着已知错误收尾)。
- 对话历史延续(implement.md 要求“一个项目多轮对话持续迭代”):没有用
  Claude Agent SDK 自带的 `resume`/本地 session 落盘机制(那依赖 worker
  进程本机的 `~/.claude/projects` 状态,重启就丢、也不是 design.md D3
  定义的权威状态),改为 `apps/worker/src/prompt.ts` 把
  `messages` 表里该项目此前的对话原样拼进本次 prompt 文本(连同新指令),
  权威状态仍然是 Postgres `messages` 表 + 对象存储快照,agent 也可以随时
  用工具桥直接读沙箱里的当前文件。
- 单 run 硬限制:`maxTurns`(默认 50,`AGENT_MAX_TURNS` 可覆盖)+
  `AbortController` 配合 `setTimeout`(默认 10 分钟,`AGENT_RUN_TIMEOUT_MS`
  可覆盖)在到时后 `abort()`。`pnpm install` 单独给 5 分钟超时(环境准备
  阶段,不算在 agent 的步数预算里);若失败不会硬失败整个 run,而是把
  stderr 作为上下文塞进 prompt 交给 agent 自己诊断修复(正好对应 PRD 的
  自修复验收点)。
- run_events 落库(`apps/worker/src/runEvents.ts`):`seq` 用每个 run 独立
  的内存计数器(在第一个 `await` 前同步自增,保证并发工具调用时序仍正确),
  写 Postgres 后镜像发布到 Redis pub/sub(`atoms:run:{runId}:events`,
  channel 名/消息类型定义在新增的 `packages/shared/src/queue.ts`,供 M4 的
  SSE 端点订阅);pub/sub 发布失败只记 log,不影响 run 本身(Postgres 才是
  权威记录)。`tool_use`/`tool_result` 事件由 `tools.ts` 的
  `withEventLogging` 包装器在工具真正执行前后各写一条(避免用 assistant
  消息流里的 `tool_use` content block 反查关联 id 的额外复杂度)。
- BullMQ 队列生产者(`apps/worker/src/enqueue.ts`):
  `createAndEnqueueAgentRun` 先插入 `agent_runs`(status=queued)行再入队
  (数据库行而非队列 job 才是一次 run 是否存在的权威记录),
  `defaultJobOptions.attempts: 1`(跑失败算真失败,不做队列层自动重试消耗
  更多 token/沙箱预算,要重试由用户发新消息驱动)。这个函数是给 M4 的
  apps/web API route 复用的生产者入口。
- **真实验证(2026-07-15)**:发现本次会话所在的 agent 工具沙箱网络出口有
  策略限制 —— 对任意外部域名(含 `*.supabase.co`/`*.supabase.com`)的 DNS
  解析都被转到一个 198.18.0.0/15 私有兜底段,且非 HTTP(S) 端口(尤其
  Postgres 直连 5432)在该出口层面直接被拒绝/重置(`openssl s_client`
  对 `db.<ref>.supabase.co:5432` 立即 `unexpected eof`),而 HTTPS
  到 `<ref>.supabase.co`(REST/Storage)、`api.e2b.dev`、
  `api.deepseek.com` 均正常可达 —— 也就是说本次会话的沙箱只放行到白名单域
  名的 HTTP(S),不放行任意端口的原始 TCP(如 Postgres wire 协议),这是本次
  agent 工具执行环境的限制,与代码正确性无关。规避方式:本机用 Docker 起了
  一个临时本地 Postgres(仅用于验证,跑完即销毁,未触碰真实 `.env`/真实
  Supabase 数据),跑 `pnpm --filter @atoms/db migrate` 应用现有迁移,再用
  `DATABASE_URL=<本地临时库> pnpm --filter @atoms/worker smoke` 跑通完整真实
  链路 —— 真实 DeepSeek API 调用 + 真实 E2B 沙箱创建 + 真实 Supabase
  Storage 快照上传下载(这三者都是 HTTPS,本会话网络可达)+ 本地临时
  Postgres 承载 agent_runs/run_events/messages/projects。五个阶段全部
  PASS(细节见下方"真实 Supabase 复测"前的历史记录)。
- **真实 Supabase 复测(2026-07-15,主会话直接验证)**:根因确认并修复 ——
  Supabase 直连host `db.<ref>.supabase.co:5432` 是 IPv6-only,本会话网络
  出口没有 IPv6 路由(TCP 能连上但拿不到协议响应,`openssl s_client`
  立即 `unexpected eof`);根目录 `.env` 的 `DATABASE_URL` 已切换到
  **Session Pooler**(`postgres.<ref>@aws-0-<region>.pooler.supabase.com:5432`,
  支持 IPv4,且 5432 端口是 session 模式支持 prepared statement,不要用
  6543 的 transaction pooler,Drizzle 依赖 prepared statement)。切换后
  `pnpm --filter @atoms/db migrate` 和 `pnpm --filter @atoms/worker smoke`
  都直接对真实 Supabase 项目 `atoms-app-builder` 跑通,不再需要本地临时库:
  6 个阶段全部 PASS(`inputTokens=78614`/`outputTokens=126`/
  `durationMs=4030`/`sandboxMs=24976`;`run_events` 6 条;沙箱内真实生成
  `hello.txt`),事后用 `psql` 独立核对 `projects` 表确认冒烟测试数据已被
  teardown 清理干净(级联删除 agent_runs/run_events 一并生效)。`.env.example`
  已同步更新注释说明这个 IPv6 直连坑,后续 M4-M6 及最终 E2E 都应默认使用
  pooler 连接串,不要切回直连 host。

### M4 工作台 UI(对话 + 预览 + 代码)
- [x] 对话区:消息发送、SSE 订阅 run 事件、思考/工具调用/结果的流式渲染
- [x] 预览面板:iframe 加载沙箱预览 URL,刷新按钮,dev server 就绪检测
- [x] 代码视图:文件树 + 只读高亮查看(从快照/沙箱读取)
- [x] 对话与运行历史恢复(刷新/重开浏览器)

**M4 完成记录(2026-07-15)**:

- **发消息 → 入队复用而非重复实现**:`apps/worker/src/enqueue.ts` 和
  `apps/worker/src/redis.ts`(以及 `config.ts` 里的
  `resolveModelProvider`/`resolveModelName`)整体挪到新包
  `packages/queue`(`@atoms/queue`)。原因:`apps/web` 需要直接调用
  `createAndEnqueueAgentRun`(而不是重新写一遍"插 `agent_runs` 行 +
  入队"逻辑),但让 `apps/web` 依赖 `@atoms/worker` 本身不合理(会把
  Claude Agent SDK / `@atoms/sandbox` 等 worker-only 依赖也带进 web 的依赖图,
  而且"app 依赖 app"在 monorepo 里本身就是异味)。拆出的 `@atoms/queue` 只依赖
  `bullmq`/`ioredis`/`@atoms/db`/`@atoms/shared`,`apps/web`(生产者:发消息
  入队)和 `apps/worker`(消费者:`runWorker.ts` 用它的
  `createBullMqConnection`/`createPublisherConnection`;新增
  `createSubscriberConnection` 给 SSE 端点用)都直接依赖它。
  `parseModelProvider`/`resolveProviderEnv`(读真实 provider API key、构造
  Claude Agent SDK 子进程 env)留在 `apps/worker/src/config.ts`,因为只有真正
  处理一个 run 时才需要,不是入队时的关注点。
- **预览 URL 怎么传给前端(design.md D4)**:`agent_runs` 表新增
  `preview_url text` 可空列(迁移
  `packages/db/drizzle/0001_mature_mac_gargan.sql`,已在真实 Supabase 项目
  `atoms-app-builder` 上跑过 `drizzle-kit migrate`)。新增沙箱工具
  `expose_port`(`apps/worker/src/tools.ts`):agent 在确认 dev server 就绪后
  调用它,内部用已有的 `exposeSandboxPort` 拿到 E2B 公网 URL,通过
  `SandboxToolsOptions.onExposePort` 回调把 URL 写回 `agent_runs.preview_url`
  (`processRun.ts`)。没有新增 `run_event_type` 枚举值(避免 `ALTER TYPE ...
  ADD VALUE` 迁移的额外复杂度)——`expose_port` 沿用已有的
  `tool_use`/`tool_result` 事件由 `withEventLogging` 通用记录一遍,只是把
  成功文案固定为 `formatPreviewUrlSummary(url)` = `"Preview URL: <url>"`
  (新增 `packages/shared/src/preview.ts`,连同
  `parsePreviewUrlFromSummary`/`EXPOSE_PORT_TOOL_NAME` 一起导出)。前端
  `use-workbench.ts` 收到 SSE `tool_result` 事件、`payload.name ===
  "expose_port"` 且 `isError === false` 时用 `parsePreviewUrlFromSummary`
  解析出 URL,立刻更新本地 `run.previewUrl`(不必等 DB 往返/下一次
  轮询)——DB 列本身是"翻新页面/重开浏览器"时的权威来源(见下一条)。每次
  run 开始时(`processRun.ts` 状态转 `running` 那一步)显式把
  `preview_url` 置回 `null`:上一个 run 的沙箱已经销毁,旧预览 URL 必定是
  死链接,不清空的话刷新页面会展示一个打不开的 iframe。系统提示
  (`systemPrompt.ts`)新增"每个 run 都必须启动 dev server 并在确认可访问后
  调用 `expose_port`"的强制要求(否则本轮不会有可视化预览)。
- **SSE 重连怎么补历史事件(design.md D1/D4,`apps/web/src/app/api/runs/
  [runId]/events/route.ts`)**:连接建立时先从 Postgres 按 `seq` 顺序把
  该 run 已有的 `run_events` 全部推一遍(从 `Last-Event-ID` 请求头指定的
  seq 之后开始,默认 0,即全量),再判断 run 状态:若已是终态
  (done/failed/cancelled)直接关闭流(不订阅一个不会再有消息的
  channel);否则订阅 Redis pub/sub(`@atoms/queue` 的
  `createSubscriberConnection`,`runEventsChannel(runId)`),订阅成功后再补一次
  "订阅生效前遗漏的事件"(重复调用同一个按 seq 过滤的查询)。所有事件
  (无论来自初始 replay、订阅后的 catch-up、还是实时 pub/sub 消息)都过同一个
  同步的 `emit()` 函数去重/排序——它在无 `await` 的情况下比较并更新
  `lastSeq`,所以初始 replay 和 catch-up 之间即使有并发写入也不会漏发或重发。
  每条 SSE 消息都带 `id: <seq>`,原生 `EventSource` 断线自动重连时会带
  `Last-Event-ID` 请求头,天然复用同一套"从某个 seq 之后重放"逻辑,不需要
  额外的重连协议。收到 `type: "done"` 事件后服务端主动关闭流(不用等客户端
  断开),客户端(`use-workbench.ts`)收到 `done` 后也主动
  `source.close()`,双保险避免 `EventSource` 对一个已经结束的 run 无意义
  重连。
- **代码视图数据来源的取舍**:选择只从 Supabase Storage `snapshots`
  bucket 里最近一次快照读取(`apps/web/src/lib/snapshot-files.ts`),不读
  "当前活跃沙箱"。原因:(1) 沙箱只在 run 运行期间存在,run 一结束
  `processRun.ts` 就在 `finally` 里销毁它(见下面的"已知限制"),项目大多数
  时间根本没有活跃沙箱,"从沙箱读"覆盖不了大多数场景;(2)
  快照本来就是 design.md D3 定义的权威项目状态,不依赖 run 是否在跑,逻辑更
  简单统一。实现上复用 `@atoms/sandbox` 的存储 key 约定/下载函数,但**不**
  通过包的主入口(`@atoms/sandbox` 的 `index.ts` 会连带 `export * from
  "./client"`,即 `e2b` SDK),而是新增了一个只有 `storage.ts` 的
  子路径导出 `@atoms/sandbox/storage`(改了 `packages/sandbox/package.json`
  的 `exports` 字段)——`apps/web` 只需要"从对象存储读一个 tarball",没有
  理由把整个沙箱 provider SDK (`e2b`) 也拖进 web 的依赖图。本地解包用系统
  `tar`(`spawn`,和 `packages/sandbox/src/snapshot.ts` 打包快照时同样的
  思路),下载/解包/读取每次请求都重新做一遍(不做跨请求缓存),对 MVP 规模
  的模板项目足够快,换取实现简单、没有缓存失效的复杂度。只读文件查看目前是
  纯等宽 `<pre>` 文本,**没有做语法高亮**(prd.md 提到"高亮"是加分项,不是
  强制项;引入高亮库不是这次的重点,记录为后续可加项)。文件路径做了
  traversal 防护(解析后必须仍在临时解压目录内,否则视为"文件不存在"而不是
  报错细节,避免信息泄露)。
- **对话/运行历史恢复**:项目页 `page.tsx`(Server Component)一次性拉取
  `listMessagesForProject`(全部历史消息)+
  `getLatestAgentRunForProject`(最新一次 `agent_runs` 行,含
  `preview_url`/`status`),作为初始 props 交给客户端组件树(新增
  `workbench-shell.tsx` 作为唯一的 client boundary,持有共享状态的
  `use-workbench.ts` hook,`chat-panel.tsx`/`workbench-view.tsx` 都是它的
  纯展示型子组件)。只有当最新 run 的状态是 `queued`/`running`(即用户在
  一次运行进行中刷新/重开页面)才会在挂载时自动发起 SSE 重连;已经是终态的
  run 不重连(SSE 端点即使被请求也会在 replay 完立即关闭,行为一致,只是没
  必要在挂载时就发起这次请求)。发消息后 UI 立刻乐观地把用户消息塞进本地
  `messages` 状态,SSE 收到 `done` 事件后重新 `GET
  /api/projects/[slug]/messages` 拉一次权威消息列表(而不是自己在前端拼出
  assistant 消息),保证展示的内容和 DB 完全一致。
- **真实验证(2026-07-15,本次会话)**:起了真实的 `apps/worker dev` +
  `apps/web dev`(`apps/web/.env.local` 新增,内容与根目录 `.env` 对齐,
  Next.js 只认自己目录下的 env 文件)。因为登录是纯前端 Supabase JS
  客户端调用(没有可以直接 curl 的登录 API),用 Supabase Admin API
  (service role key)建了一个已确认邮箱的测试用户、`signInWithPassword`
  换真实 session,再手工按 `@supabase/ssr` 的 cookie 约定(`sb-<project-
  ref>-auth-token`,`base64-` + base64url(JSON.stringify(session)))拼出
  `Cookie` 头,让 curl 能像真实浏览器一样带认证态调用所有 API route——不是
  临时绕过鉴权,路由本身的鉴权逻辑全程原样生效。完整走了一遍:注册项目 →
  发消息(`POST /api/projects/{slug}/messages`,真实入队)→
  `GET /api/runs/{runId}/events` 用 curl 实时观察 SSE 输出,确认:
  历史 replay 与 seq 严格递增且不重复、`tool_use`/`thought`/`tool_result`
  事件内容和 `apps/worker` 真实产出的一致、`expose_port` 的
  `tool_result.summary` 精确是 `"Preview URL: https://3000-xxx.e2b.app"`
  格式、run 结束时收到 `type:"done"` 后服务端主动关闭连接(用 `pgrep`/`ss`
  确认 curl 进程和连接都已退出,不是客户端超时硬中断)。用
  `Last-Event-ID` 请求头验证了"只重放晚于该 seq 的事件"这条重连路径。核对
  真实 Postgres 数据:`agent_runs` 落到 `status=done`、
  `input_tokens=80115`/`output_tokens=1090`/`duration_ms=26574`/
  `sandbox_ms=40595`、`preview_url` 有值;`run_events` 恰好 30 行,seq
  1..30 连续无缺口;`messages` 表里 user + assistant 各一条,和
  `GET /api/projects/{slug}/messages` 返回的一致。又验证了
  `GET /api/projects/{slug}/files`(真实读到 agent 生成的
  `src/App.tsx` 等文件树)和 `.../files/content?path=...`(真实拿到
  `App.tsx` 完整源码;确认 `../../../etc/passwd` 之类的 traversal 请求返回
  404 而不是 500 或文件内容——这是本次验证中发现并修复的一个真实 bug,见下）。
  验证完毕后清理:`psql` 删除本次创建的两个测试项目(级联删除
  agent_runs/run_events/messages)、Admin API 删除两个测试用户,再停掉两个
  dev 进程。
- **验证中发现并修复的 bug**:`apps/web/src/lib/snapshot-files.ts` 的
  `getProjectFileContent` 对 path traversal 的检测最初是 `throw new
  Error("Invalid file path")`,这个普通 `Error` 不会被
  `withExtractedSnapshot` 外层专门捕获 `FileNotFoundError` 的 `.catch()`
  识别,导致穿透到 API route 变成未处理异常、Next.js 返回裸 500(而不是
  预期的"文件不存在"404)。修复:traversal 情况改为直接 `throw new
  FileNotFoundError(...)`,和真正的"文件不存在"走同一条路径 —— 两者从
  调用方视角本就该是同一种"要不到这个文件"的结果,不需要区分,也避免向
  客户端暴露"你的路径合法但踩了越界检查"这种细节。
- **已知限制(非本次引入,M2/M3 遗留,记录供未来里程碑参考)**:
  `processRun.ts` 在每个 run 的 `finally` 块里无条件 `destroySandbox`,
  run 一结束沙箱立刻销毁,`preview_url` 指向的 E2B URL 几乎同时失效(本次
  验证里实测:run 完成几秒后再 `curl` 同一个 preview URL 已经是 502)。也
  就是说当前预览面板只在"run 正在跑"期间真正可用(这正是本次验收要求的核心
  场景:发消息 → 实时看着应用被生成 → 预览随之更新),但 run 一结束用户就
  不能再回来交互刚生成的应用了,除非发下一条消息触发新 run。这与
  design.md D3 描述的"空闲超时自动销毁"(暗示应该是沙箱闲置一段时间才回收,
  而不是每个 run 结束立刻强制 kill)不完全一致,但改动
  `processRun.ts` 的沙箱生命周期(比如让沙箱运行完 run 后继续存活到
  `DEFAULT_SANDBOX_TIMEOUT_MS` 自然到期,或把沙箱生命周期与"工作台会话"
  而非"单次 run"绑定)是一个有成本/安全权衡的独立架构决策,不在本次
  "M4:接 UI"的范围内,本次未改动,只记录下来留给用户决定是否值得作为后续
  里程碑处理。**(2026-07-15 check agent 已修复,见下方"M4 沙箱生命周期修复
  (check agent, 2026-07-15)"。)**

### M4 沙箱生命周期修复(check agent, 2026-07-15)

**这是一个必须立即修的 bug,不是"记录留给未来"**:上面 M4 记录的"已知限制"
直接违反 design.md D3("沙箱是临时的:每次 agent 运行(或工作台会话)按需
创建/恢复,空闲超时自动销毁"——意图是恢复优先、空闲才销毁,不是"每个 run
结束就销毁"),也会导致 prd.md 两条验收标准实测失败("Agent 自动生成代码
并在预览面板中展示可交互的应用"、"继续输入'把主题改成深色',预览随之更新
(增量修改,不重建项目)")——因为旧实现下,用户看到预览的窗口只有 run 运行
期间的几秒钟,run 一结束预览立刻 502。

- **核心改动:沙箱生命周期从"绑定单次 run"改为"绑定项目"**。`projects` 表
  新增两列(迁移 `packages/db/drizzle/0002_complete_ink.sql`,已在真实
  Supabase 项目 `atoms-app-builder` 上跑过 `drizzle-kit migrate` 验证):
  - `active_sandbox_id text`:项目当前可复用的 E2B 沙箱 ID。
  - `sandbox_last_used_at timestamptz`:该沙箱最近一次被某次 run 使用
    (创建/恢复/跑完)的时间,驱动空闲超时清理。
- **新文件 `apps/worker/src/sandboxLifecycle.ts`**:
  - `tryResumeProjectSandbox(project)`:如果项目有 `active_sandbox_id`,
    尝试 `resumeSandbox` + `isSandboxRunning` 检查;任何失败(沙箱已被
    销毁、已过 E2B 自身超时、瞬时 API 错误)一律返回 `undefined` 而不是
    抛错,调用方据此退回"创建新沙箱 + 从快照恢复"这条 M2 就已经验证过的
    旧路径——和项目第一次跑 run 时完全一样。
  - `markProjectSandboxUsed(projectId, sandboxId)`:把 `active_sandbox_id`
    /`sandbox_last_used_at` 写回项目行。在两个时间点各调用一次:①刚拿到
    沙箱 handle(无论是恢复的还是新建的)就立刻写一次——即使后面 agent
    执行崩溃,这个沙箱也已经被跟踪到,不会变成没人管、只计费不清理的孤儿
    沙箱;②run 真正跑完(agent 查询结束、无论成功失败)后再写一次,把空闲
    倒计时的起点刷新为"最后一次实际使用"而不是"跑之前"。
  - `cleanupIdleProjectSandboxes()`:查所有 `active_sandbox_id` 不为空且
    `sandbox_last_used_at` 早于 `resolveSandboxIdleTimeoutMs()`(默认 30
    分钟,`SANDBOX_IDLE_TIMEOUT_MS` 可覆盖)的项目,尝试 resume+destroy
    对应沙箱(失败也无所谓,大概率是已经被 E2B 自己的 `timeoutMs` 回收
    了),然后无条件清空这两列。**取舍**:没有做成独立的定时任务/cron 进程
    ——而是作为 `processAgentRun` 每次处理一个新 run 时顺手做的一步(best
    effort,包一层 try/catch,清理失败不影响本次 run)。这在当前 MVP
    流量规模下足够"不会立刻销毁、但也不会无限占用":只要还有任何项目在跑
    run,所有项目的空闲沙箱都会被捎带清理;即使 worker 完全空闲没有任何
    新 run 触发清理,E2B 自己对沙箱设置的 `timeoutMs`(创建/恢复沙箱时显式
    传入,同样是 `resolveSandboxIdleTimeoutMs()`)也会兜底把沙箱本身回收,
    不会出现"清理进程从来没跑所以沙箱永远占用"的情况。
- **`processRun.ts` 改动**:
  - run 开始时先跑一次 `cleanupIdleProjectSandboxes()`(best-effort)。
  - 用 `tryResumeProjectSandbox(project)` 代替原来的无条件
    `createSandbox`;能恢复就跳过"restore snapshot / seed template"这一步
    (文件已经在沙箱里,不需要重新展开);恢复不了才走原来的
    "restoreSnapshotIntoSandbox → 不存在则 seedSandboxDirectory" 路径。
  - 拿到沙箱 handle 后立刻 `markProjectSandboxUsed`,run 跑完(在
    `captureSandboxSnapshot` 之后)再调用一次刷新空闲时间戳。
  - **删除了 `finally` 块里无条件的 `destroySandbox` 调用**——这就是本次修复
    的核心一行改动,其余都是让这一行删除本身是安全的支撑设施(不删的话,
    沙箱能被跟踪到又能被复用又能被空闲回收,但每个 run 结束时还是会被强杀,
    等于白做)。
  - **一并修的关联 bug(本次验证中发现)**:旧代码在每个 run 开始时无条件把
    `agent_runs.preview_url` 置为 `null`,理由是"沙箱已经没了、旧 URL 必定
    死链接"——这个理由在沙箱不再每次销毁之后不再成立,但如果原样保留"无条件
    置空"的行为,会出现另一个真实体验问题(验证过程中真的复现了):当同一
    沙箱被复用、agent 判断改动很小/Vite HMR 已经生效因而这一轮**没有**再调
    `expose_port` 时,这个 run 的 `preview_url` 会一直是 `null`,前端预览面板
    因此变空白——尽管底层应用其实还活得好好的,复用的是上一轮那个仍然可访问的
    URL。修复:run 开始时,如果本轮成功恢复了已有沙箱,就把"本项目最近一次
    带有非空 `preview_url` 的历史 run"(不一定是上一条,可能连续好几条 run 都
    没调 `expose_port`)的 URL 先填进这一轮的初始值,而不是无脑置空;只有确实
    创建了全新沙箱(旧 URL 必然已经死掉)时才置空。
  - **顺带修的另一个不相关 bug(同一次真实验证中发现,纯基础设施抖动)**:验证
    过程中真实撞到过一次 Supabase pooler 连接瞬时超时
    (`CONNECT_TIMEOUT aws-0-ap-southeast-1.pooler.supabase.com:5432`),发生
    在 `processAgentRun` 函数体最开头的第一条 DB 查询,早于函数自身的
    `try/catch`,导致错误直接从 `processAgentRun` 里逃逸、只有 BullMQ 的
    `worker.on("failed")` 接住了它——而 M3 的入队设计是 `attempts: 1`(有意为
    之,失败不在队列层自动重试,交给用户发新消息驱动),这意味着这一条
    `agent_runs` 行会永远卡在 `queued`/`running`,UI 上表现为转圈转到天荒地老。
    这和沙箱生命周期本身无关,但既然真实撞上了就顺手修了:`runWorker.ts` 的
    `worker.on("failed")` 处理器现在会尝试把该 run 更新为 `status: "failed"`
    (带上错误信息),但只在这行当前状态**不是**终态时才写(`notInArray`
    过滤),确保不会覆盖 `processAgentRun` 自己已经写好的结果——纯粹是"万一
    连 `processAgentRun` 自己的 try/catch 都没触发到"这种极端情况下的兜底。
- **真实端到端验证(2026-07-15,check agent,真实 DeepSeek + 真实 E2B + 真实
  Supabase,无 mock)**:注册测试用户、建项目、连续发了 6 轮真实消息(过程中
  发现并修复上面两个关联 bug,所以前几轮是用修复前/修复中的代码跑的,最后
  仍完整复测过一遍全部行为):
  1. "创建一个 hello world 页面" → agent 写 `App.tsx`、后台起 `pnpm dev`、
     `curl` 验证 200、调 `expose_port`,run 完成,`preview_url` 有值,
     `projects.active_sandbox_id` 首次写入(如 `iq3w9el7w71wt1c6cu9a3`)。
  2. run 完成后 **1 分钟以上**,直接 `curl` 该 `preview_url`,持续 `HTTP 200`
     ——不再是修复前"run 完成几秒后就 502"。
  3. 相隔约 65 秒发第二条消息"把标题改成 Hello Atoms,颜色改成蓝色":
     `run_events` 显示 agent 这次**没有**重新 `pnpm dev`,而是直接
     `curl localhost:3000` 验证已在运行的 dev server(HMR 生效),这次agent
     判断不需要重新 `expose_port`;数据库确认 `active_sandbox_id` 全程
     **完全相同**(沙箱真实被复用,不是重新创建),修完关联 bug 后
     `preview_url` 正确回落到上一次的有效值而不是变 `null`。
  4. 再连续追加两轮增量修改("加一行字"、"背景色改浅灰"),`active_sandbox_id`
     全程保持不变;`curl` 沙箱内 `/src/App.tsx` 源码确认标题/颜色/新增文字/
     背景色四次增量修改**全部**原地叠加生效(不是每次重建项目)——对应
     prd.md"增量修改,不重建项目"这条验收标准。
  5. **空闲清理路径**(不等真实 30 分钟):手工把
     `projects.sandbox_last_used_at` 改到 40 分钟前,单独调用
     `cleanupIdleProjectSandboxes()`,确认沙箱被真实销毁
     (`active_sandbox_id`/`sandbox_last_used_at` 清空),旧 `preview_url`
     此后 `curl` 变 `502`——验证清理路径确实会终结沙箱,不是只清 DB 不清真实
     资源。
  6. **验证清理后仍能正常工作**(M2 快照恢复路径未被破坏):
     `active_sandbox_id` 清空后再发一条消息,`run_events` 确认这次
     `preview_url` 初始为 `null`(全新沙箱,旧 URL 确实已死)、agent 拿到新
     沙箱 ID(与之前不同)、`curl` 新沙箱内的 `/src/App.tsx` 确认此前四轮
     增量修改的全部内容(标题/颜色/新增文字/背景色)都从快照原样恢复——
     快照 capture/restore 链路在新的生命周期管理下完全没有退化。
  验证完毕后清理:`psql` 删除测试项目行(级联删除 agent_runs/run_events/
  messages)、脚本删除该项目在 Storage `snapshots` 桶里的快照对象、脚本
  `destroySandbox` 掉验证过程中最后一个仍然存活的沙箱、Admin API 删除两个
  测试用户、停掉本次为验证起的 `apps/worker dev`/`apps/web dev` 两个进程。
- **常规检查(同一次 check agent pass)**:
  - `pnpm lint && pnpm typecheck` 全绿(修复前后各跑一遍确认)。
  - M4 新增的几个 API 路由(`/api/projects/[slug]/messages`、
    `/api/projects/[slug]/files`、`/api/projects/[slug]/files/content`、
    `/api/runs/[runId]/events`)逐个读过:全部先 `supabase.auth.getUser()`
    校验登录,再用 `getProjectBySlugForOwner(slug, user.id)` 或(SSE 端点)
    直接查 `agent_runs` → `projects` 并比对 `project.ownerId === user.id`
    做归属校验,未发现能访问到别人项目数据的路径。
  - path traversal 修复(`apps/web/src/lib/snapshot-files.ts`)读过,确认
    越界路径确实抛的是 `FileNotFoundError`(和真正的"文件不存在"走同一条
    404 路径),不是普通 `Error` 穿透成裸 500;仓库里另一个会拼接用户输入
    路径的地方(`packages/sandbox` 的 `shellQuotePath`)已经有单引号转义
    处理 shell 元字符,未发现类似风险点。
  - SSE 断线重连(`Last-Event-ID` → 按 `seq` 重放)逻辑读过:重放/订阅/
    catch-up 三段共用同一个同步的 `emit()` 做去重与顺序保证,收到
    `Last-Event-ID` 头会正确从该 seq 之后重放,行为健壮;唯一的补充发现是
    上面已经修的"run 卡在非终态"问题(不属于 SSE 本身,而是它依赖的
    `agent_runs.status` 永远不会被写成终态)。

### M5 发布链路
- [ ] 发布 API:入队 build job → 沙箱内 pnpm build → dist 上传 deployments/{projectId}/{version}/
- [ ] /apps/[slug]/[...path] 回源路由:最新 deployment、SPA 回退 index.html、缓存头
- [ ] 模板 base path 注入与验证(子路径下资源无 404、路由可刷新)
- [ ] 发布状态 UI(未发布/发布中/已发布/失败 + 访问链接)

### M6 收尾验证(本次会话范围:本地验证,域名/Cloudflare/云主机不执行,见 design.md「本次会话的执行范围」)
- [ ] docker-compose.prod.yml:web + worker + redis 三服务编排(生产模式,对照 design.md 阶段二 Runbook 编写,本次不实际连接远程主机执行部署)
- [ ] E2E 脚本:注册→建项目→"做一个待办事项应用"→预览可交互→"改深色主题"→发布→**本机 `http://localhost:3000/apps/{slug}/` 可访问**(不经 Cloudflare/域名)
- [ ] MODEL_PROVIDER=deepseek 全流程回归
- [ ] README:本地启动步骤 + 环境变量清单;部署章节记录 design.md 阶段二 Runbook 链接,标注为"待执行,需要用户提供域名/云主机后手动跑通"
- [ ] lint / typecheck 全绿
- [ ] **后续待办(不阻塞本次任务完成)**:购买/申请域名(eu.org 或促销域名二选一,见 design.md)→ 按 Runbook 部署到腾讯云香港区 → cloudflared 具名 Tunnel 绑定域名 → 验证 SSE 在公网可用

## Validation

```bash
pnpm lint && pnpm typecheck
pnpm --filter @atoms/sandbox smoke   # M2 沙箱冒烟
pnpm --filter @atoms/web build
pnpm e2e                              # M6 核心闭环脚本
```

## Review Gates

- Gate 1(M2 后):沙箱冒烟通过 + 成本确认(E2B 计费/CubeSandbox 就绪)再进入 M3。
- Gate 2(M4 后):人工体验核心对话闭环,确认交互可用再做发布链路。
- Gate 3(M6):对照 prd.md Acceptance Criteria 逐条勾验。

## Rollback Points

- 各里程碑独立成 commit;M5 发布路由为纯新增,可整体回退不影响工作台。
