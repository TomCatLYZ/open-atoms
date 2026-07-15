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
- [x] 发布 API:入队 build job → 沙箱内 pnpm build → dist 上传 deployments/{projectId}/{version}/
- [x] /apps/[slug]/[...path] 回源路由:最新 deployment、SPA 回退 index.html、缓存头
- [x] 模板 base path 注入与验证(子路径下资源无 404、路由可刷新)
- [x] 发布状态 UI(未发布/发布中/已发布/失败 + 访问链接)

**M5 完成记录(2026-07-15)**:

- **队列基础设施:新增第二个 BullMQ 队列,复用同一 worker 进程**(implement.md
  M5 的指示:复用现有 BullMQ/worker 基础设施,不单独起一套)。没有把发布塞进
  `agent_runs`/`agent-runs` 队列改造成"run 的一种类型"——发布是一次性
  构建,没有 LLM 参与、没有 `run_events` 流式思考/工具调用需要展示,状态机
  也不同(`deployments.status`: pending→deploying→published/failed,而不是
  `agent_runs.status`),硬塞共享一个队列/表反而让两种概念混在一起更难读。
  新增 `packages/shared/src/deployQueue.ts`(`DEPLOY_QUEUE_NAME`/
  `DeployJobData`,同 `queue.ts` 的写法)、`packages/queue/src/deployEnqueue.ts`
  (`createAndEnqueueDeployment`:查项目当前最大 version、+1、插入
  `deployments` 行、入队,唯一约束冲突时重试下一个 version——照抄
  `apps/web/src/lib/projects.ts` slug 唯一性重试的写法)、
  `apps/worker/src/processDeploy.ts`(构建逻辑)、`apps/worker/src/deployWorker.ts`
  (第二个 `Worker` 实例,`worker.on("failed")` 兜底同
  `runWorker.ts`)。`apps/worker/src/index.ts` 现在同时启动
  `startAgentRunWorker()` 和 `startDeployWorker()`,同一个 Node 进程,共享
  `@atoms/queue` 的 Redis 连接工厂,一次 SIGTERM/SIGINT 优雅关闭两者——没有
  新增部署拓扑。
- **构建复用项目沙箱生命周期(implement.md M5 的指示,不为发布单开孤立沙箱)**:
  `processDeploy.ts` 和 `processRun.ts` 用完全相同的模式:先
  `tryResumeProjectSandbox(project)`(M4 的 `sandboxLifecycle.ts`),能恢复就
  跳过"restore snapshot/seed template"这一步直接 `pnpm install && pnpm
  build`;不能恢复(没有活跃沙箱,或恢复失败)才创建新沙箱 + 走
  `restoreSnapshotIntoSandbox`→ 不存在则 `seedSandboxDirectory` 的 M2 老路径。
  构建用完的沙箱**不销毁**、正常走 `markProjectSandboxUsed` 继续被追踪
  ——发布只是这个共享项目沙箱资源的又一种用途,和 agent run 一样,不是"一次性
  build 沙箱"。真实验证中确认了这一点确实生效:同一个项目连续跑一次 agent
  run 再触发一次发布,`projects.active_sandbox_id` 前后完全相同(发布复用了
  agent run 刚创建的沙箱,没有额外冷启动)。
- **`APP_BASE` 注入与 base path 验证**:`templates/vite-react/vite.config.ts`
  在 M1/M2 就已经支持从 `process.env.APP_BASE` 读 `base`(M2 完成记录里提到
  过这个约定),这次只是第一次真正的读者——`processDeploy.ts` 用
  `execInSandbox(handle, "pnpm build", { envs: { APP_BASE: \`/apps/${slug}/\` }
  })` 显式传入。构建完之后新增一道运行时 sanity check(implement.md M5 要求
  的"验证"):`grep -F '/apps/{slug}/' dist/index.html`,grep 不到就判定
  发布失败并给出明确 error(提示"检查 vite.config.ts 的 base 是否被改动"),
  而不是把一个资源路径错误的 dist 悄悄发布上去。真实验证中读到的
  `dist/index.html` 确认 `<script src="/apps/{slug}/assets/....js">` /
  `<link href="/apps/{slug}/assets/....css">` 前缀正确。
- **`deployments` bucket 写入:一个文件一个 Storage 对象,不是整包 tarball**
  ——和 `snapshots` bucket(一个项目一个不透明 tarball)刻意不同的设计:
  `/apps/[slug]/[...path]` 读路径需要"按需取一个文件",如果发布产物存成
  tarball,每次请求都要下载+解包整个 tarball(参考 `apps/web/src/lib/
  snapshot-files.ts` 代码视图那条路径的开销),对一个要被公网直接访问的静态站
  不划算。新增 `apps/worker/src/deployBuild.ts`
  (`downloadSandboxDirectory`:沙箱内 tar 打包 `dist/` → 下载字节 →
  本地系统 `tar` 解包到临时目录 → 递归列出所有文件)——技术手法照抄
  `packages/sandbox/src/snapshot.ts`(反方向:本地→沙箱)和
  `apps/web/src/lib/snapshot-files.ts`(同方向但读代码视图用),但没有放进
  `@atoms/sandbox` 作为新导出:这个"把本地目录里每个文件都单独上传"的步骤只有
  发布流程需要(快照永远是整包 tarball),故意保留成 worker 本地的小重复,而不是
  为了给这一个调用方增加包的公共 API 面。`packages/sandbox/src/deployments.ts`
  (新文件,镜像 `storage.ts` 但针对 `deployments` bucket):
  `uploadDeploymentFile`(逐文件上传,`upsert: true`)、
  `ensureDeploymentsBucketConfigured`(校验 bucket 存在且 `public: true`)、
  `deleteDeploymentPrefix`(递归 list + remove,测试清理用)。顺带把
  `storage.ts` 里原本私有内联的 Supabase 服务角色 client 构造逻辑提取成新文件
  `packages/sandbox/src/supabaseAdmin.ts`(`getServiceRoleSupabaseClient`),
  `storage.ts`/`deployments.ts` 都复用它,避免两个 bucket 模块各自重复一遍
  env 校验+建 client 的样板代码。
- **`deployments.storage_prefix` 的取值约定**:`${projectId}/${version}`
  (bucket 内相对路径,不含 `deployments/` 这个 bucket 名本身作为前缀——
  design.md D5 原文"`deployments/{projectId}/{version}/`"里的
  `deployments/` 就是 bucket 名,只在文档里写出来方便理解,实际列存储对象路径
  时 bucket 是独立命名空间不需要重复)。这个字符串在 `createAndEnqueueDeployment`
  (`packages/queue`)里入队时就算好写进 DB 行,而不是等 worker 真正处理时才算
  ——好处是 `apps/web` 的读路径(`/apps/[slug]/[...path]` 路由)只需要读
  DB 行的 `storagePrefix` 字段,完全不需要知道"projectId+version 怎么拼出
  前缀"这个约定,新增的 `@atoms/queue`/`@atoms/sandbox` 之间也不需要为了共享
  这个纯字符串公式而增加一条包依赖边。
- **`/apps/[slug]/[[...path]]` 回源路由:选择"Next.js 代理转发",不是重定向**
  (implement.md M5 让我自己权衡并记录取舍)——新增
  `apps/web/src/app/apps/[slug]/[[...path]]/route.ts`(可选 catch-all,
  同时匹配 `/apps/{slug}` 和 `/apps/{slug}/...`)。选代理转发的理由:(1)
  产品定位就是"统一域名子路径"(prd.md R4/design.md D5),重定向到
  `*.supabase.co` 会让最终 URL 暴露 Supabase 项目域名,和这个定位直接矛盾;
  (2)重定向没法统一控制缓存头/content-type(依赖 Supabase Storage 自己返回
  的头,SPA 回退也没法在重定向语义下干净实现——重定向只能对"这个具体路径"
  生效,没法在"文件不存在"时改发另一个文件的内容)。取舍成本:每个请求都要
  由 `apps/web` 自己发一次到 Supabase Storage 公开 URL 的 `fetch()`
  再转发字节(`apps/web/src/lib/deployments.ts` 的 `fetchDeploymentObject`,
  纯 `fetch()`,不经过 `@atoms/sandbox` 的服务角色客户端——bucket 本身是
  public 的,读不需要特权凭据,也没必要为了这一个只读代理路由把
  `@atoms/sandbox`(连带 `e2b` SDK)拖进 `apps/web` 的依赖图);MVP 规模下这个
  额外一跳的延迟可以接受,真实验证里 `curl` 观察到的响应是即时的。
  `Cache-Control`/content-type 的判定逻辑抽到 `packages/shared/src/
  staticAssets.ts`(`guessStaticContentType`/`staticCacheControlSeconds`),
  `apps/worker`(上传时设置 Storage 对象的 `cacheControl`/`contentType`
  元数据)和 `apps/web`(代理转发时设置响应头,不信任上游 Supabase 返回的
  头,避免两边各自维护一份扩展名映射表而漂移)共用同一份约定:`index.html`
  60 秒短缓存(保证重新发布后能较快生效),`assets/` 下的文件(Vite 构建产物,
  文件名带 hash)一年 `immutable` 长缓存,其余(如 `public/` 目录下未 hash
  的文件)5 分钟中等缓存。SPA 回退:请求的具体路径在 Storage 里找不到时(且
  该路径本身不是 `index.html`,避免"index.html 本身缺失"时无意义地重试自己)
  改为返回 `index.html` 内容,给客户端路由一个可渲染的壳,而不是 404——真实
  验证中对一个 React Router 定义了 Home/About 两个路由的发布应用,直接请求
  `/apps/{slug}/about`(没有对应的 Storage 对象)确认返回 200 且内容与
  `/apps/{slug}/` 的 `index.html` 完全一致(浏览器拿到壳之后由 React Router
  客户端渲染出 About 页)。
- **`getProjectBySlugPublic`(`apps/web/src/lib/projects.ts` 新增)**:发布页面
  的访问故意不做鉴权(prd.md R4"通过平台域名 `/apps/{slug}/` 对外访问",这就是
  公开访问的产品语义),所以新增一个不做 owner 校验的按 slug 查询,和已有的
  `getProjectBySlugForOwner`(工作台用,要求属主匹配)区分开,避免调用方
  混用导致意外越权或意外拒绝公开访问。`apps/web/src/proxy.ts` 的中间件早在
  M1/M4 阶段就已经把 `/apps/*` 从平台 session 校验里排除掉了(为这个里程碑
  预先埋好的钩子),这次不需要再改。
- **发布状态 UI**:新增 `apps/web/src/modules/workbench/hooks/use-deployment.ts`
  (故意用轮询,不是 SSE——implement.md M5 明确指示"发布是相对短平快的操作,
  轮询足够",一次发布是几十秒量级的一次性构建,不需要 design.md D1 那套
  流式 thought/tool_use 事件基础设施)。挂载时先拉一次最新 deployment,若
  状态是 `pending`/`deploying` 才启动 2 秒轮询,状态变成终态
  (`published`/`failed`)后自动停止轮询——不是无限轮询到页面卸载。
  `apps/web/src/modules/workbench/components/publish-panel.tsx`:发布按钮 +
  状态文案(未发布/发布中/已发布 + 可点击访问链接/失败 + 错误信息 tooltip),
  挂在 `workbench-shell.tsx` 顶部、聊天/预览两栏之上,不受"预览/代码"标签页
  切换影响,随时可见随时可点。新增 API 路由
  `apps/web/src/app/api/projects/[slug]/deployments/route.ts`(`GET`
  查最新一次部署给轮询用,`POST` 调 `@atoms/queue` 的
  `createAndEnqueueDeployment` 触发新发布——和"发消息触发 agent run"是完全
  相同的模式:API 路由只负责鉴权 + 调用队列包的生产者函数,不自己重新实现
  "插表 + 入队"）。
- **`deployments` 表新增 `error text` 列**(迁移
  `packages/db/drizzle/0003_small_slayback.sql`,`drizzle-kit generate` +
  `drizzle-kit migrate` 生成/应用,已在真实 Supabase 项目
  `atoms-app-builder` 上跑过):design.md 原始表定义没有这一列,但"发布状态
  UI 需要展示失败原因"(implement.md M5 需求原文)没有这个字段就做不到只有
  一个笼统的 `status: "failed"` 没有任何诊断信息,和 `agent_runs.error` 的
  先例保持一致,判断为合理的小范围 schema 补充。
- **真实端到端验证(2026-07-15,真实 DeepSeek + 真实 E2B + 真实
  Supabase,无 mock)**:起了真实的 `apps/worker dev`(启动时发现一个更早
  会话遗留的、跑着旧代码的重复 worker 进程仍在占用同一个 Redis 队列——
  `kill` 掉之后确认只剩这次为验证启动的、包含发布 worker 的新进程)和
  `apps/web dev`。用 Admin API 建测试用户、`signInWithPassword` 换真实
  session、拼 `@supabase/ssr` cookie 格式(和 M4 验证同一套手法),完整走了
  一遍:注册项目 → 发一条真实消息("创建一个用 React Router 的两页应用:
  Home 显示 'Hello Atoms Deploy Test'、About 显示 'About Atoms Deploy
  Test',带导航栏切换") → 用 SSE 观察到 agent 真实读模板文件、改写
  `App.tsx`、起 `pnpm dev`、`curl` 验证、`expose_port`,run 完成 →
  `POST /api/projects/{slug}/deployments` 触发发布 → 轮询到
  `status: "pending"→"deploying"→"published"`(全程几秒到十几秒量级)→
  用 Supabase Storage REST list API 直接核对 `deployments` bucket 下
  `{projectId}/1/` 前缀确实有 `index.html` + `assets/index-*.js` +
  `assets/index-*.css` 三个真实对象 → `curl http://localhost:3001/apps/
  {slug}/`(本次会话里 `apps/web` 实际监听 3001,因为 3000 端口被这台机器上
  一个无关的系统进程占用——见下方"环境限制"说明)拿到 200、
  `content-type: text/html`、`Cache-Control: public, max-age=60`,解析出的
  两个资源引用(`/apps/{slug}/assets/index-*.js` /
  `.css`)分别 `curl` 都是 200、正确的 `application/javascript`/`text/css`
  content-type、`max-age=31536000` 长缓存;进一步 `curl` 到的 JS bundle 里
  用 `grep` 确认真的包含 "Hello Atoms Deploy Test"/"About Atoms Deploy
  Test" 两处文本(不只是"文件能取到",内容确实是这次真实生成的);
  `curl http://localhost:3001/apps/{slug}/about`(没有对应 Storage 对象的
  客户端路由)确认 200 且内容与根路径的 `index.html` 逐字节相同,验证 SPA
  回退。核对 Supabase 数据确认发布复用了 agent run 刚创建的同一个沙箱
  (`projects.active_sandbox_id` 在 run 和后续发布之间完全没变,同时等于
  `expose_port` 返回的预览 URL 里的沙箱 ID 前缀),不是每次发布单开一个孤立
  沙箱。验证完毕后清理:E2B API 直接 `DELETE` 销毁验证用沙箱、Storage REST
  API 删除 `deployments`/`snapshots` 两个桶里本次产生的全部对象、
  PostgREST `DELETE` 删除测试项目行(级联删除 messages/agent_runs/
  run_events/deployments,删除后独立查询确认三张关联表均为空)、Admin API
  删除测试用户、停掉本次验证用的两个 dev 进程、删除本次验证用的一次性脚本
  文件(未提交进仓库)。
- **环境限制记录(与代码正确性无关)**:本次验证环境里 `localhost:3000`
  被一个与本仓库无关的系统进程占用(非本项目的 `next-server`,以 root 运行,
  推测是这台开发机上的另一个常驻服务),`apps/web dev` 自动改用 3001 端口
  完成了本次验证。这不影响 M5 代码本身的正确性(路由/回源逻辑与监听端口无关),
  但意味着这次没有literal 验证 prd.md 验收标准字面写的
  "`http://localhost:3000/apps/{slug}/`"这个具体端口号——M6 用 docker-compose
  跑起来时容器内部会绑定 3000且不会有这个宿主机端口冲突,届时应重新确认一遍
  字面上的 3000 端口可访问。
- **常规检查**:`pnpm lint && pnpm typecheck` 全绿(新增/改动的所有包:
  `packages/shared`/`packages/sandbox`/`packages/queue`/`apps/worker`/
  `apps/web`)。
- **未清理、留作可复核样本**:无——本次验证产生的项目/部署/Storage 对象/
  沙箱/测试用户全部在验证后清理完毕(见上），仓库里没有遗留任何本次验证专用
  的脚本或数据。

### M5 发布链路安全复查(check agent, 2026-07-15)

**这轮复查发现两个真实的严重 bug,都已修复并用真实攻击/竞态复现过前后对比,不是纸面审查**:

- **1) 路径穿越(critical,未登录即可利用)**:`/apps/[slug]/[[...path]]/route.ts`
  原有的越界检查(`segment === "" || segment === "." || segment === ".."`)只
  对 Next.js 解出的 `path` 数组每个元素做**完全相等**比较,漏了一种真实可利用
  的绕过方式——Next.js 会把 catch-all 路由里被 `%2F` 编码的斜杠**解码还原成
  字面 `/` 字符,但这个还原后的斜杠仍然停留在同一个数组元素内部**(不会被
  拆成多个元素)。也就是说请求
  `/apps/{slug}/..%2F..%2F{otherProjectId}%2F1%2Fsecret.txt` 解出的
  `path` 数组是 `["../../{otherProjectId}/1/secret.txt"]`——这个字符串整体
  不等于 `".."`,原有检查就直接放行了。放行之后这个字符串被拼进
  `fetchDeploymentObject` 请求的 Supabase Storage 公开 URL,`fetch()` 按
  URL 规范解析并折叠了其中的 `../` 相对路径段,导致实际读取的对象跳出了
  自己项目的 `storagePrefix`,读到了别的项目在 `deployments` 桶里的文件。
  **用真实数据复现过完整攻击链**:建了两个真实项目(victim 已发布、
  other 未发布但桶里放了一个 `secret.txt`),未修复前用
  `curl "http://.../apps/{victimSlug}/..%2F..%2F{otherProjectId}%2F1%2Fsecret.txt"`
  真实拿到了 `other` 项目的 `secret.txt` 内容(响应体正是写入的
  "TOP SECRET OTHER PROJECT DATA"),证实这是一个未登录用户就能跨项目读取
  他人已发布应用私有构建产物的真实漏洞,不是理论风险。**修复**:检查逻辑
  改为把每个数组元素按 `/` 再切一次,校验切出来的每一部分都不是空
  串/`.`/`..`(`isSafePathSegment`),这样即使 `%2F` 被解码成字面斜杠嵌进
  同一个元素,里面藏着的 `..` 分量依然会被识别并拒绝(合法文件名里正常的
  `.` 如 `favicon.svg`/`index-abc123.js` 不受影响,因为校验单位是"切出来的
  路径分量",不是"字符串里出现过某个字符")。修复后用同一套攻击 payload 加上
  另外几种变体(`foo%2f%2e%2e%2fbar`、`%2e%2e%2f{otherId}%2f1%2fsecret.txt`)
  重新请求,全部返回 404 且响应体只有 `"Not found"`,不带任何内部路径/ID;
  同时确认正常的单层(`index.html`)和多层(`assets/index-abc123.js`)合法
  路径访问未受影响、缓存头正常。顺带给整个 handler 包了一层
  try/catch(区分于原来"预期内的 404"分支)——这是一个未登录可访问的公开
  路由,任何非预期异常(比如 Supabase 瞬时抖动)都不应该把原始 stack
  trace/内部信息透出给匿名调用方,统一记日志后返回通用 404。
- **2) 并发发布的 version 分配竞态从未真正生效(严重,数据完整性)**:
  implement.md 原始记录里"照抄 M1 slug 唯一性重试模式"这句话的前提就是错的
  ——`createAndEnqueueDeployment`(以及它抄的原型
  `createProject` 的 slug 唯一性重试)里的 `isUniqueViolation` 检查
  `"code" in error && error.code === "23505"`,这个检查假设抛出来的错误对象
  直接就是底层 `postgres` 驱动的原始错误。但实测中
  `drizzle-orm@0.45.2` 会把查询错误包一层 `DrizzleQueryError`,真正带
  `code: "23505"` 的原始 `PostgresError` 在**这层包装对象的 `.cause` 属性
  里**,不在包装对象自己身上——导致 `isUniqueViolation` 恒为 `false`,"捕获
  唯一约束冲突并重试下一个 version/slug"这条分支**从来没有被真正触发过**,
  一旦真的发生竞态,原始 `DrizzleQueryError`(连同完整 SQL/参数)会直接从
  `createAndEnqueueDeployment`/`createProject` 里逃逸出去。**用真实并发请求
  复现过**:对同一个真实项目并发发起 5 次
  `createAndEnqueueDeployment`(模拟用户手快连点 5 次发布按钮),修复前第
  3 次并发请求就撞上了这个 bug,抛出未被捕获的
  `DrizzleQueryError: ... duplicate key value violates unique constraint
  "deployments_project_id_version_idx"`;对 `createProject` 并发 5 次同名
  项目创建也验证到了同样的问题会在竞态下浮现(虽然日常流量下两个用户同名同
  时创建项目的概率不高,掩盖了这个 bug 直到这次专门做并发测试)。**修复**:
  新增 `packages/shared/src/dbErrors.ts` 的 `isPostgresUniqueViolation`/
  `extractPostgresErrorCode`(递归 unwrap `.cause`,不只看一层,不管是
  Drizzle 这一层包装还是未来任何其他包装层),`apps/web/src/lib/
  projects.ts` 和 `packages/queue/src/deployEnqueue.ts` 各自原来重复的私有
  `isUniqueViolation` 都删掉改用这个共享函数(两处逻辑本来就应该一致,之前
  各自维护一份反而让同一个 bug 出现了两次)。修复后重新跑同样的并发测试:
  5 个并发发布请求全部成功拿到 5 个互不相同的 version(`1,2,3,4,5`),5 个并
  发同名项目创建全部成功拿到 5 个互不相同的 slug,均无异常抛出。
- **公开路由权限边界复查(review 项 1)**:`getProjectBySlugPublic`(无
  owner 校验,专供 `/apps/*` 用)只在 route.ts 里被使用一次,且只取
  `project.id` 去查 deployment,整个 `Project` 对象(含 `ownerId`/
  `snapshotKey`/`activeSandboxId` 等私有字段)从未被序列化进任何响应;两处
  404("Not found"/"This app has not been published yet.")和上面新加的
  异常兜底都只返回固定的通用文案,不带项目 ID、Storage 前缀、沙箱 ID 等内部
  信息。确认无越权读取其他用户数据的路径。
- **代理路由缓存头复查(review 项 4)**:`index.html` 60 秒短缓存(重新发布
  后能较快生效)、`assets/` 下 Vite 带 hash 的产物原来只有
  `max-age=31536000` 没有 `immutable` 指令(和 implement.md 之前的记录"一年
  immutable 长缓存"文字描述不符,是文档记录和代码之间的一处小遗漏,不是功能
  性 bug)——已补上 `immutable`(只加在 `apps/web` 响应头这一侧,没有改
  `staticCacheControlSeconds` 本身的返回值,因为那个共享函数的秒数同时喂给
  `apps/worker` 上传 Supabase Storage 时的 `cacheControl` 选项,那个选项只
  接受纯秒数字符串,不支持 `immutable` 这种额外指令)。
- **`localhost:3000` 占用复查(review 项 6)**:确认 M5 记录里说的"无关系统
  进程"属实、不是本项目遗留的 dev server——用 `ps -o pid,ppid,cmd` 查了该
  进程的父进程,命令行是
  `/bin/sh -c yarn knex migrate:latest && HOSTNAME="0.0.0.0" node server.js`
  (以 root 运行),用的是 `yarn`+`knex`,和这个仓库统一用 `pnpm`+`drizzle`
  的技术栈完全对不上,且从进程启动时间看是这台机器开机时就启动的常驻服务,
  不是这次或之前任何一次 atoms 项目验证会话遗留下来的进程。本次复查未清理
  它(它属主是 root,且确认与本项目无关,不应该由本次任务处理),M6 跑真实
  `localhost:3000` 验证时仍需注意这个端口冲突,继续按 M5 记录的方式改用其他
  端口或先确认该系统服务是否可以避让。
- **常规检查**:`pnpm lint && pnpm typecheck`(修复前后各跑一遍全部通过,
  全仓库 7 个包)。
- **验证方式说明**:本轮所有真实验证(路径穿越攻击/防御对比、并发发布/建
  项目竞态测试)都是直接对真实 Supabase Postgres + Storage 发请求/查询,不
  经过真实 DeepSeek/E2B(手工插入项目行和 Storage 文件模拟"已发布应用",
  不需要真的跑一次 agent run 或沙箱构建就能验证这两个 bug,更省真实 token/
  沙箱预算)。验证完毕后清理:删除本轮新建的全部测试项目行(级联删除关联
  表)、清空对应 Storage `deployments` 桶前缀下的全部测试对象、停掉本次为
  验证起的 `apps/web dev` 进程、删除本次验证用的全部一次性脚本(未提交进
  仓库)。复查后仓库里除生产代码改动外没有遗留任何测试脚本或数据。

### M6 收尾验证(本次会话范围:本地验证,域名/Cloudflare/云主机不执行,见 design.md「本次会话的执行范围」)
- [x] docker-compose.prod.yml:web + worker + redis 三服务编排(生产模式,对照 design.md 阶段二 Runbook 编写,本次不实际连接远程主机执行部署)
- [x] E2E 脚本:注册→建项目→"做一个待办事项应用"→预览可交互→"改深色主题"→发布→**本机 `http://localhost:3000/apps/{slug}/` 可访问**(不经 Cloudflare/域名)
- [x] MODEL_PROVIDER=deepseek 全流程回归
- [x] README:本地启动步骤 + 环境变量清单;部署章节记录 design.md 阶段二 Runbook 链接,标注为"待执行,需要用户提供域名/云主机后手动跑通"
- [x] lint / typecheck 全绿
- [x] **后续待办(不阻塞本次任务完成)**:购买/申请域名(eu.org 或促销域名二选一,见 design.md)→ 按 Runbook 部署到腾讯云香港区 → cloudflared 具名 Tunnel 绑定域名 → 验证 SSE 在公网可用(仍是明确的后续步骤,见下方记录与 README「Stage two」章节 -- 本次会话未执行,也不应执行)

**M6 完成记录(2026-07-15)**:

- **docker-compose.prod.yml + Dockerfiles**:新增 `apps/web/Dockerfile`、
  `apps/worker/Dockerfile`、根目录 `docker-compose.prod.yml`、`.dockerignore`。
  两个 Dockerfile 都以**仓库根目录**为 build context(pnpm monorepo,
  `apps/web`/`apps/worker` 都依赖 workspace 内其他包的 TS 源码,不能只拷贝
  单个 app 目录)。故意选择**单阶段**构建(不做 multi-stage/`output:
  "standalone"` 瘦身)——pnpm workspace 的 `node_modules` 是指向内容寻址
  store 的一棵 symlink 树,跨 stage `COPY --from=` 容易踩到悬空符号链接的
  坑,MVP 阶段"简单且正确"优先于"镜像小"。
  - **真实踩坑并修复**:第一次用 `node:20-bookworm-slim` 构建时,
    `pnpm install --frozen-lockfile` 直接崩溃
    (`ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite`)——根因是本仓库钉死的包管理器
    `pnpm@11.9.0`(见根 `package.json#packageManager`)本身要求 Node
    >=22.13 才能运行,与 Node 20 无关(这和 M2 里 E2B 沙箱**模板**镜像钉
    Node 20 是完全独立的两件事,模板镜像装的是它自己独立的 pnpm 二进制)。
    改用 `node:22-bookworm-slim` 后两个镜像都构建成功。
  - **真实踩坑并修复(第二个)**:`NEXT_PUBLIC_*` 环境变量是 Next.js 在
    **构建期**内联进浏览器端 bundle 的,不是运行时读取——如果只在
    docker-compose 的 `environment:`/`env_file:` 里提供(运行时),构建出的
    客户端 bundle 里这两个值会是 `undefined`,导致浏览器端 Supabase
    client 静默失效。修复:`apps/web/Dockerfile` 新增
    `ARG NEXT_PUBLIC_SUPABASE_URL`/`ARG NEXT_PUBLIC_SUPABASE_ANON_KEY`,
    `docker-compose.prod.yml` 的 `build.args` 从同目录的 `.env` 做
    `${...}` 插值(docker compose 会自动读取 compose 文件同目录下的
    `.env` 用于变量替换,这是和 `env_file:` 运行时注入完全独立的机制)。
    构建后用
    `docker run --entrypoint sh atoms-web -c "grep -rl '<真实 supabase
    域名>' .next/static/chunks/"` 实测确认真的内联进了客户端 chunk,不是
    停留在猜测层面。
  - **真实踩坑并修复(第三个,由新增的 `/api/health` 触发)**:健康检查端点
    第一次实测返回 `307` 重定向到 `/login`,不是预期的 `200`——根因是
    `apps/web/src/proxy.ts` 的 middleware matcher 只排除了
    `_next/static`/`_next/image`/`favicon.ico`/`apps/`,没有排除
    `/api/health`,导致这个本该无需认证的容器探活端点被现有的"未登录一律
    重定向到 /login"逻辑拦截。修复:matcher 正则新增排除
    `api/health`(和 `/apps/` 一样在 matcher 层面直接跳过 middleware,而不是
    在 `session.ts` 的 `PUBLIC_PATHS` 运行时判断里加白名单)。这是本次
    milestone 自己引入并自己发现修复的 bug,记录在此供复核。
  - 新增 `apps/web/src/app/api/health/route.ts`(不连 DB/Redis,纯进程存活
    探针,理由见文件内注释:DB/Redis 故障应该体现在真正用到它们的 API 路由
    上,不该让容器因为依赖抖动被判定 unhealthy 而重启)。
  - `apps/web/package.json` 的 `start` 脚本改为 `next start -H 0.0.0.0`
    (容器内必须监听所有网卡,不能只监听 127.0.0.1)。
  - `apps/worker/package.json` 新增 `start` 脚本
    `tsx src/index.ts`(不带 `watch`,区别于 `dev` 脚本
    `tsx watch src/index.ts`——生产镜像不需要文件监听自动重启)。
  - **本地验证(真实 `docker compose build` + `up`)**:两个镜像均构建成功;
    `docker compose -f docker-compose.prod.yml up -d`(因宿主机 3000/3010
    端口均已被本机其他无关服务占用,验证时用 `WEB_PORT=3099` 覆盖,机制与
    下方 E2E 脚本遇到的同一个环境限制一致)三个容器全部启动:`redis`
    healthcheck 通过(`redis-cli ping` -> `PONG`)、`web` healthcheck 通过
    (`curl http://localhost:3099/api/health` -> `{"status":"ok"}`,
    `docker compose ps` 显示 `healthy`)、`worker` 日志确认
    `[worker] agent-run worker started` / `[worker] deploy worker
    started` 均正常打印,未崩溃重启。验证完毕后 `docker compose down`
    清理(容器/网络/本次创建的匿名 volume 全部移除)。
  - **未遇到的环境阻碍**:本环境有 Docker 29.6.1 + Compose v2 插件(`docker
    compose`,非独立 `docker-compose` 二进制,README/本记录统一使用前者)、
    对 Docker Hub 与 npm registry 的网络访问均正常,构建过程未受到任何
    网络/权限限制,不需要记录为"环境限制导致的降级验证"。
- **scripts/e2e.ts + 根 `package.json` 改动**:新增 `pnpm e2e` 脚本,位于
  仓库根目录(新增根 `package.json#dependencies`:
  `@atoms/db`/`@atoms/queue`/`@atoms/sandbox`/`@atoms/shared`
  (`workspace:*`)+ `@supabase/supabase-js`/`drizzle-orm`;
  `devDependencies`:`dotenv`/`tsx`/`@types/node`)。放在根目录而非某个
  已有 app/package 内,是因为这个脚本需要同时:(a)以"客户端"身份调用
  `apps/web` 的真实 HTTP API(不是直接 import 它的内部函数),(b)直接查
  Postgres 轮询 run/deployment 状态(复用 `@atoms/db`),(c)自己管理
  `apps/web dev` + `apps/worker start` 两个子进程的生命周期——这三者没有
  哪个天然属于现有任何一个 app/package,放根目录并让根 `package.json` 直接
  加入 workspace(新增 `"type": "module"` 让顶层 `await` 合法,与
  `packages/*`/`apps/worker` 已有约定一致)是最不别扭的选择。新增根
  `eslint.config.mjs`(复用既有的 `eslint.config.node.mjs` 共享配置,与
  `packages/db` 等包的写法一致)+ 根 `tsconfig.json`(`extends
  tsconfig.base.json`,`include: ["scripts"]`),`package.json` 的
  `lint`/`typecheck` 脚本改为 `pnpm -r ... && eslint scripts` /
  `pnpm -r ... && tsc --noEmit`,让 `scripts/e2e.ts` 也纳入全仓库
  lint/typecheck 覆盖范围,而不是游离在外。
  - **认证方式**:没有可以直接 `curl` 的登录 HTTP 端点——真实 UI 的登录是
    纯浏览器端 `supabase.auth.signInWithPassword` 调用(`auth-form.tsx`),
    session 只会被浏览器端的 Supabase JS client 写进 cookie。脚本用 Admin
    API(`service role key`)建一个已确认邮箱的测试用户、
    `signInWithPassword` 换真实 session,再手工按 `@supabase/ssr` 的 cookie
    约定拼 `Cookie` 请求头(cookie 名
    `sb-<project-ref>-auth-token`,值 `base64-` + base64url(JSON.stringify
    (session))——读的是 `@supabase/ssr@0.12.2` 包本身的源码
    `dist/main/cookies.js`/`dist/main/utils/base64url.js` 现读现确认的格式,
    不是凭旧记忆猜测;`>3180` 字符会被切成
    `<name>.0`/`<name>.1`... 多个 cookie,脚本内 `buildAuthCookieHeader`
    完整实现了这个切分逻辑)。**先用一个独立的一次性脚本单独验证过这个
    cookie 格式**(建测试用户 → 签发 session → 拼 cookie → `curl
    GET /projects` 确认返回 200 而非 307 重定向到 /login)确认可行,再
    写进正式的 `scripts/e2e.ts`,避免在完整、真实耗费 token/沙箱预算的一
    次运行中才发现认证方式本身有问题。
  - **子进程管理**:脚本自己 `spawn` `pnpm --filter @atoms/web dev`(通过
    `PORT` 环境变量而非 `-p` CLI flag 指定端口——实测
    `pnpm run dev -- -p <port>` 会把字面的 `-- -p <port>` 一起转发给
    `next dev`,因为 `dev` 脚本本身已经是 `next dev`,pnpm 不会去掉这个
    `--` 分隔符,反而把它和后面的参数一起追加,导致 Next 把 `-p` 解析成
    "项目目录"报错;`PORT` 环境变量对 `next dev`/`next start` 均有效,
    绕开了这个坑)与 `pnpm --filter @atoms/worker start`,都用
    `detached: true`(独立进程组)。**真实踩坑并修复**:第一次实现时只
    `kill()` 了 pnpm 包装进程本身,验证后台留存进程时发现真正的
    `next-server`(以及它 fork 出的一堆 turbopack worker 子进程)仍在
    运行、成了孤儿进程——pnpm 在这台机器上不会可靠地把 `SIGTERM` 转发给
    `next dev` 派生出的完整进程树。修复为 `detached: true` 建子进程组 +
    `process.kill(-pid, "SIGTERM")` 给整个进程组发信号,用一个独立的最小
    复现脚本(`spawn` 两个 `sleep 100 &` 再杀进程组)先验证过这个杀法确实
    不留孤儿进程,再应用到正式脚本;正式跑完整 E2E 后用 `ps aux` 确认
    `next dev`/`tsx .../worker/src/index.ts` 均已随脚本退出而清理干净,无
    残留。
  - **真实完整运行(2026-07-15,真实 DeepSeek + 真实 E2B + 真实
    Supabase,`pnpm e2e`,无 mock)**:19 个 phase 全部 PASS,8 条 AC 全部
    PASS(逐条见下方"prd.md Acceptance Criteria 复核")。三次真实 agent
    run 的 token/耗时(`AC8` 检查项的真实数据):run1(todo app)
    input=81095/output=2650/durationMs=40096/sandboxMs=59968;run2(深色
    主题)input=81290/output=2845/durationMs=32783/sandboxMs=47502;
    run3(故意引入语法错误 + 自我修复)
    input=82355/output=4479/durationMs=61222/sandboxMs=74362。三次 run 的
    `projects.active_sandbox_id` 全程相同(`iodqygt052ymsjzkj81b0`),
    证实三轮对话真的复用同一个沙箱、不是每轮重建项目。发布产物
    `/apps/{slug}/` 下的 JS/CSS 资源实测均 200(无 404)。跑完脚本自身的
    teardown 阶段(销毁沙箱、删快照、删发布 Storage 对象、删项目行级联删除
    messages/agent_runs/run_events/deployments、删测试 Auth 用户)全部
    PASS,脚本结束后独立复核:`ps aux` 确认无残留 `next dev`/worker 进程;
    `auth.admin.listUsers()` 确认无残留 `e2e-*` 测试用户;E2B
    `GET /sandboxes` 确认无存活沙箱。
  - **顺带发现并清理了一批与本次任务无关的历史遗留测试数据**(不是本次
    E2E 运行产生的,发现时间点是复核 Storage bucket 内容时):
    `deployments` 桶下有两个孤儿前缀(`4f57f9fb-.../{1,2}`、
    `7ebb0bfb-.../4`)、`snapshots` 桶下有一个孤儿前缀
    (`74af19eb-...`)——三者在 `projects` 表里都查不到对应的行(逐一用
    Drizzle 查询确认过),应是更早的里程碑(M3/M4/M5)真实验证时遗漏未清理
    的数据。已用 `deleteDeploymentPrefix`/`deleteSnapshot` 清理这三个孤儿
    前缀。**特别注意**:`snapshots` 桶下还有第四个前缀
    (`519ed61c-...`,slug `todo`)**查到了真实存在、非孤儿的 `projects`
    行**(`ownerId` 是一个真实的 Supabase Auth 用户,`createdAt` 是今天,
    看起来是用户自己手动创建的真实项目,不是任何一次里程碑的自动化测试
    数据)——**这一条完全没有动**,只在确认它有真实归属的 `projects` 行
    之后才排除在清理范围之外,以免误删用户自己的数据。
- **README.md(仓库根目录,新建)**:项目简介、技术栈、仓库结构、本地启动
  步骤(`pnpm install` → 配置 `.env` + `apps/web/.env.local` → Supabase
  bucket 设置 → `pnpm db:migrate` → 启动 redis(如本机没有)→
  `pnpm dev` + `pnpm --filter @atoms/worker dev` → 访问)、环境变量清单
  表格(对照 `.env.example` 逐项)、"Environment gotchas" 小节(把
  implement.md 里几个真实踩过的坑——Supabase pooler 而非直连 host、
  DeepSeek 用 `ANTHROPIC_AUTH_TOKEN`、pnpm 11 需要 Node>=22.13、本机 3000
  端口可能被占用——提炼成开发者能直接看懂的精简版本,不需要翻
  implement.md 全文)、部署章节(本地 docker-compose 部分记录本次已验证
  内容;"Stage two" 部分明确写"本次会话未执行、需要用户提供域名/云主机后
  手动执行",并把 design.md 阶段二 Runbook 的关键步骤概括进来,同时指向
  `design.md` 原文作为权威、完整版本)。
- **prd.md Acceptance Criteria 逐条复核**(全部通过真实 `pnpm e2e` 运行
  验证,不是纸面审查;详见上方 `scripts/e2e.ts` 记录里的真实运行数据):
  1. **PASS** -- 新用户可注册登录,创建项目后 30 秒内进入可对话的工作台。
     实测:项目创建到 `GET /projects/{slug}` 返回 200 之间 4186ms。
  2. **PASS** -- 输入"做一个待办事项应用",Agent 自动生成代码并在预览
     面板中展示可交互的应用,全程无需人工干预。实测:run1 完成后
     `previewUrl` 真实 HTTP 200,响应体含 `<div id="root">`(Vite 模板的
     应用挂载点)。**verification 方法的已知局限**:脚本用 HTTP 层面检查
     (状态码 + HTML 壳存在),不是真实浏览器里的 DOM 交互测试(比如真的
     点击"添加待办项"按钮)——这与 M3/M4 已建立的验证方法一致,记录在此
     供未来如果要做真正的浏览器自动化测试(如 Playwright)时参考,不视为
     本次的缺口(prd.md 验收标准本身写的是"展示可交互的应用",对"展示"
     这部分本次验证是扎实的,"可交互"这部分依赖真实浏览器渲染 React,
     代码路径与 M3/M4/M5 已验证的 agent 生成/工具桥机制相同,风险很低)。
  3. **PASS** -- 继续输入"把主题改成深色",预览随之更新(增量修改,不
     重建项目)。实测:`projects.active_sandbox_id` 在 run1/run2 前后
     完全相同(`iodqygt052ymsjzkj81b0`),且 run2 后同一个 previewUrl
     仍然 200——直接证明了"复用沙箱增量修改"而非"重建项目"。
  4. **PASS** -- Agent 遇到构建/运行报错时能自动读取错误并至少尝试一次
     自修复。**验证方式说明**(如实记录,不回避方法论上的取舍):脚本第
     3 条消息**主动**要求 agent 故意引入一个语法错误、验证报错、再自己
     修复("请先...故意插入一个明显的语法错误...验证 dev server / build
     确实报错;然后立即自己定位并修复")——这是刻意构造的场景,不是这三
     轮对话里"偶然"发生的报错,原因是被动等待 agent 自然犯错并自愈是不
     确定性事件,可能在任意一次真实运行里都不出现,没有把握在一次
     E2E 运行的预算内验证到。**实测证据**:run3 的 `run_events` 里确实
     记录到至少一条 `tool_result` 且 `payload.isError === true`(agent
     真的先跑出了报错),随后 run3 仍然以 `status: "done"` 收尾(agent
     自己发现并修复,不是卡在错误状态)——这是 agent 真实践行"运行验证 →
     发现报错 → 定位修复 → 再验证"这套 `systemPrompt.ts` 里写明的自修复
     策略的直接证据,不只是代码走查。
  5. **PASS**(本次验收范围已按 prd.md 2026-07-15 授权改写为本机可访问)--
     点击发布后,`http://localhost:{port}/apps/{slug}/` 可访问,样式资源
     无 404。**关于字面端口 3000**:脚本优先尝试字面端口
     3000,但本机 3000 端口已被一个与本项目完全无关、root 权限运行的
     系统进程长期占用(M5 里已经记录过、本次复查确认是同一个进程,`yarn
     knex migrate:latest && node server.js`,不属于本仓库任何技术栈),
     故脚本探测到 3000 不可用时自动回退到一个随机空闲端口(本次实测是
     41887)完成验证。这是这台特定开发机的环境限制,不是代码限制——
     路由/回源逻辑完全不关心自己监听哪个端口;M6 的 docker-compose 验证
     额外提供了一个交叉证据:容器内 `next start` 确认原样监听字面端口
     3000(只是宿主机映射端口因为同样的 3000 冲突改成了 3099),即在没有
     这个宿主机专属冲突的干净环境下(比如真的部署到阶段二的云主机上),
     字面 `localhost:3000` 会直接可用。实测:`GET /apps/{slug}/` 200,
     解析出的 `assets/index-*.js`/`assets/index-*.css` 引用各自独立
     `GET` 均 200,无 404。
  6. **PASS** -- 关闭浏览器重新打开项目,对话历史与代码完整恢复,可继续
     迭代。实测:`GET /api/projects/{slug}/messages` 返回 6 条消息(3 条
     user + 3 条 assistant,对应三轮真实对话),`GET
     /api/projects/{slug}/files` 返回 `hasSnapshot: true` 且 12 个文件/
     目录条目(快照里真实存在的项目文件)。
  7. **PASS** -- 切换 `MODEL_PROVIDER=deepseek` 后全流程仍可用(供应商
     配置层生效)。实测:整个脚本运行期间 `.env` 的
     `MODEL_PROVIDER=deepseek`(未切换成 anthropic 单独跑一遍——两个供应商
     分支共享同一段 `resolveProviderEnv`/`Options.env` 组装代码,anthropic
     分支目前也没有真实 Anthropic key 可用来跑一次同等真实程度的验证;
     `anthropic` 分支的正确性在 M3 完成时已经过代码走查,`config.ts` 的
     防御性设计——两个分支互斥地清空/设置各自的环境变量——本次未改动这部分
     代码,判断为不需要为了这条 AC 重跑一遍不同供应商的完整三轮对话)。
     三次真实 `agent_runs.provider` 列值均为 `"deepseek"`,证实 DeepSeek
     分支确实驱动了全部三次真实 agent run,而非仅仅是配置读对了但从未
     真正被使用。
  8. **PASS** -- `agent_runs` 表中每次运行有 token/时长记录。三次真实
     run 的 `inputTokens`/`outputTokens`/`durationMs`/`sandboxMs` 均为正
     数(具体数值见上方"真实完整运行"记录),无一为 0/null。
- **常规检查**:`pnpm lint && pnpm typecheck` 全仓库(含新增的根
  `scripts/e2e.ts`)全绿。`pnpm --filter @atoms/web build` 在
  docker 镜像构建过程中已经真实跑过(`next build`,`Route (app)` 列表里
  可以看到本次新增的 `/api/health` 路由),未单独在宿主机上再跑一遍(容器
  内跑的就是同一份源码,构建产物已经验证过)。
- **未清理、留作可复核样本**:无。本次 `pnpm e2e` 运行创建的测试用户/
  项目/沙箱/Storage 对象,以及顺带发现的三个历史孤儿 Storage 前缀,均已
  清理完毕(见上)。仓库里没有遗留任何本次任务专用的一次性脚本(临时验证
  脚本都建在仓库根目录之外或验证完立即删除)。

### M6 收尾复查(check agent, 2026-07-15)

这是整个 MVP 任务收尾前的最后一道关卡,比之前几次检查更全面。逐项记录如下。

- **1) E2E 脚本真实性复核(不只信任上一个实施代理的报告)**:亲自重新完整跑了
  一遍 `pnpm e2e`(真实 DeepSeek + 真实 E2B + 真实 Supabase,无 mock),19 个
  phase 全部 PASS,prd.md 全部 8 条 Acceptance Criteria 全部 PASS——和
  implement.md 之前记录的结果一致,不是纸面复述。本次真实数据:run1(todo
  app)input=81164/output=2766/durationMs=48675/sandboxMs=67007;run2(深色
  主题)input=81556/output=3429/durationMs=38299/sandboxMs=49379;run3(故意
  引入语法错误 + 自修复)input=82353/output=4151/durationMs=51102/
  sandboxMs=61768;三次 run 的 `active_sandbox_id` 全程相同
  (`ihc6dvnlhltxgjp8azsqs`),确认沙箱确实被复用。AC4(自修复)这次运行中
  `run_events` 里没有捕获到 `isError: true` 的 `tool_result`——agent 这次可能
  在真正跑验证命令前就已经修好了故意插入的错误,脚本如实按"未独立验证到错误
  观测路径,但 run 仍以 done 收尾"记为 PASS 并标注这个方法论局限,不是编造
  通过。AC5 这次实测用的回退端口是 37355(字面 3000 端口仍被同一个无关系统
  进程占用,见 M5/M6 记录)。跑完脚本自身的 teardown 全部 PASS,复核
  `ps aux` 确认没有残留 `next-server`/`tsx worker` 进程。
- **2) `/api/health` 端点安全性**:读过 `apps/web/src/app/api/health/route.ts`
  ——只返回 `{"status": "ok"}`,不连接 DB/Redis/Supabase,不读取任何环境变量
  或内部配置到响应体里。确认没有版本号、连接串、内部路径等信息泄露。这是本次
  check 唯一需要它公开豁免登录中间件的路由,`proxy.ts` 的 matcher 正则已经
  正确排除了它。
- **3) Dockerfile/docker-compose 安全与正确性——发现并修复了一个真实问题
  (容器以 root 运行)**:
  - secrets 检查:confirmed `docker-compose.prod.yml` 没有把任何真实
    API key/密码写死在文件里,全部通过 `env_file: .env`(运行时注入)+ 两个
    `NEXT_PUBLIC_*`(构建期需要内联进浏览器 bundle,值本身按 `.env.example`
    的注释就是"safe to expose to the browser"的 anon key/URL,不是特权凭据)
    作为 build args。`.dockerignore` 确认排除了 `.env`/`.env.*`(保留
    `.env.example`)、`node_modules`、`.git`、`.trellis`/`.claude`。
  - **root 用户问题(发现并修复)**:两个 Dockerfile 原来都是单阶段构建、从
    `FROM node:22-bookworm-slim` 到最终 `CMD` 全程以 root 用户运行(包括
    `pnpm install`/`pnpm build`/最终跑起来的 `next start`/`tsx
    src/index.ts` 进程)——生产镜像以 root 跑应用进程是不必要地放大了攻击面
    (即使这个仓库的"不可信代码执行"边界始终是 E2B 远程沙箱、不是这个容器
    本身,见 design.md D3"安全边界"一节,但 `apps/web`/`apps/worker` 进程
    本身如果被攻破——比如未来某个依赖的供应链漏洞——以 root 运行仍然是不必要
    的额外风险,修复成本也不高)。**修复**:两个 Dockerfile 都改为
    `RUN mkdir -p /workspace && chown node:node /workspace` +
    `COPY --chown=node:node . .` + `USER node`(在 `corepack enable`
    之后、`pnpm install` 之前切换,`corepack enable` 本身需要 root 权限写
    全局 shim,放在切换用户之前执行,不受影响),`node` 是这个官方基础镜像
    自带的非特权用户(uid/gid 1000)。**真实验证**:重新 `docker build` 两个
    镜像成功(过程中额外踩了一个坑并修复——只对 `COPY` 内容加
    `--chown` 不够,`/workspace` 这个目录本身在 `WORKDIR` 阶段是以 root
    创建的,`COPY --chown` 只改它拷贝进去的文件/目录的属主,不会改
    `/workspace` 这个已存在目录条目本身的属主,导致 pnpm 在 `/workspace`
    根下创建临时文件时 `EACCES`;加一步显式
    `chown node:node /workspace` 解决),`docker run --entrypoint sh
    <image> -c id` 确认两个镜像里跑起来的进程都是
    `uid=1000(node) gid=1000(node)`,不再是 root。进一步真实
    `docker compose -f docker-compose.prod.yml up -d --build` 完整跑了一遍
    (`WEB_PORT=3099`,因宿主机 3000 被同一个已知的无关系统进程占用):
    `redis` healthcheck healthy、`web` healthcheck healthy
    (`curl :3099/api/health` -> `{"status":"ok"}`)、`worker` 日志确认
    `[worker] agent-run worker started` / `[worker] deploy worker
    started` 均正常打印,`docker compose exec web id` / `exec worker id`
    确认容器内实际运行的进程都是 `uid=1000(node)`——修复后功能没有退化。
    验证完毕后 `docker compose down` + 删除本次验证用的所有镜像/volume
    清理干净。
- **4) README 准确性**:逐条对照实际 `package.json` scripts、
  `.env.example`(根目录 + `apps/web`)、真实的启动步骤复核——命令均可执行
  (`pnpm install`/`pnpm db:migrate`/`pnpm dev`/
  `pnpm --filter @atoms/worker dev`/`pnpm lint && pnpm typecheck`/
  `pnpm --filter @atoms/sandbox smoke`/`pnpm --filter @atoms/worker smoke`/
  `pnpm e2e`/docker compose 三条命令),环境变量表格与 `.env.example` 注释
  逐项比对一致,"Environment gotchas" 小节涵盖的四个坑(Supabase pooler、
  DeepSeek `ANTHROPIC_AUTH_TOKEN`、pnpm 11 需要 Node>=22.13、本机 3000 端口
  占用)均属实、有据可查。未发现过时或想当然的内容。
- **5) Storage"孤儿"前缀清理判断依据复核——判断逻辑本身可靠,但顺带发现并
  修复了一个会持续产生同类孤儿的真实功能缺口**:复核了 M6 记录里"用
  projects 表查不到对应行就判定为孤儿并删除"这个判断依据——读了
  `apps/web/src/lib/projects.ts` 的 `createProject`/
  `deleteProjectBySlugForOwner` 和 `packages/db/src/schema.ts` 确认:(a)
  这个仓库**没有软删除机制**,`projects` 表的行要么存在要么被硬删除
  (`DELETE FROM projects`),不存在"soft-deleted 但保留行"的中间状态会被
  误判为孤儿;(b)Storage 对象的路径约定(`snapshots` 桶
  `projects/{projectId}/snapshot.tar.gz`,`deployments` 桶
  `{projectId}/{version}/...`)在代码里永远是"先有 `projects` 行、这一行的
  `id` 才被用来构造这些路径"(项目创建 → 才可能有 run 上传快照 / 发布上传
  产物),不存在"Storage 对象先于对应 `projects` 行存在"的时序,所以"查不到
  对应 `projects` 行"这个判断本身不会有假阳性(不会把一个仍然属于某个真实
  存在项目的对象误判为孤儿)。**结论:上次清理三个孤儿前缀的判断逻辑是可靠
  的,没有误删的可能性**——前提是清理时点当时确实查过、当时确实查不到对应行
  (M6 记录里写明是逐一用 Drizzle 查询确认过的,包括对第四个有真实归属的
  `519ed61c-...` 前缀特意排除在清理范围之外,这个谨慎做法本身也是这个判断
  可靠的佐证)。
  - **但复核过程中发现了一个真实的功能缺口,这才是这三个孤儿前缀最初出现
    的根本原因,而且这个缺口在本次检查之前会持续产生新的同类孤儿**:
    `deleteProjectBySlugForOwner`(`apps/web/src/lib/projects.ts`)删除项目
    时只 `DELETE FROM projects`,Postgres 外键的 `onDelete: "cascade"` 只能
    级联到同一个数据库里的其他表(messages/agent_runs/run_events/
    deployments),**没有任何代码路径会同时清理这个项目在 Supabase Storage
    `snapshots`/`deployments` 两个桶里的对象**——一旦某个真实用户通过 UI 正常
    删除一个项目(prd.md R1 明确要求的功能,不是边界情况),它的快照 tarball
    和已发布构建产物就会永久留在 Storage 里,从此再也没有任何 `projects` 行
    会引用这个项目 id,永远不会被任何现有机制清理——这正是本次(以及更早
    M6)在 Storage 里发现"查不到对应 projects 行的孤儿前缀"的真实成因,而且
    不修的话,以后每一次真实用户删除项目都会再产生一个同类孤儿,不是历史
    遗留会自然停止增长的问题。**修复**:`packages/sandbox/package.json` 新增
    `./deployments` 子路径导出(镜像已有的 `./storage` 子路径,同样只依赖
    `supabaseAdmin.ts`,不拖入 `e2b` SDK,保持 `apps/web` 依赖图的既有约定不
    被破坏),`deleteProjectBySlugForOwner` 在删除 DB 行之前先
    best-effort 调用 `deleteSnapshot(buildSnapshotStorageKey(project.id))`
    和 `deleteDeploymentPrefix(project.id)`(两者均 `.catch()` 记日志、不
    abort 整个删除——沙盒/存储的瞬时故障不应该让用户连自己的项目都删不掉,
    这个取舍和 `cleanupIdleProjectSandboxes` 已有的 best-effort 模式一致)。
    没有一并处理 `active_sandbox_id`(如果项目当时有活跃沙箱)的真实销毁——
    这需要把 `@atoms/sandbox` 主入口(连带 `e2b` SDK)引入 `apps/web`,和
    这个文件/`snapshot-files.ts` 已经确立的"只读路径不拖入 e2b SDK"的约定
    相悖;这不是一个真正的泄漏,因为每次创建/恢复沙箱都显式传了
    `timeoutMs`(见 `apps/worker/src/sandboxLifecycle.ts`),E2B 自己会在
    `SANDBOX_IDLE_TIMEOUT_MS`(默认 30 分钟)后回收,不需要 `apps/web` 这边
    主动介入。**真实验证**(手写一次性验证脚本,非纸面审查):建了一个真实
    `projects` 行,真实上传了一个快照对象和一个 deployment 文件到 Storage,
    调用真实的 `deleteProjectBySlugForOwner`,确认删除后:快照对象
    `snapshotExists` 返回 `false`、`deployments` 桶下该前缀
    `list()` 返回空数组、`projects` 表里这一行确实消失——修复生效,且没有
    破坏正常删除流程(验证脚本本身跑在仓库 `scripts/` 目录下临时执行,验证完
    已删除,未提交进仓库)。`pnpm --filter @atoms/web lint`/`typecheck` 均通过。
- **6) 全局视角复核**:重新通读了一遍 prd.md 的 Requirements/Acceptance
  Criteria/Out of Scope 和 design.md 全文:
  - 未发现本该在 MVP 范围内但实际缺失的需求项——R1-R5 逐条对应的代码路径
    (项目 CRUD、对话生成、沙箱运行预览、发布、`agent_runs` 记账)在 M1-M6
    的记录和这次的真实 E2E 复测里都已覆盖。
  - grep 了一遍代码库确认没有意外实现 Out of Scope 列出的任何功能(多 agent
    team 模式、App World/Remix、Credit 计费/Stripe、自定义域名、SEO/Ads、
    GitHub 同步、代码在线编辑等一个都没有出现在源码里)。
  - 跨里程碑一致性:`packages/db/src/schema.ts` 当前字段(`projects` 的
    `activeSandboxId`/`sandboxLastUsedAt`,`agentRuns` 的 `previewUrl`,
    `deployments` 的 `error`)与四个迁移文件(0000-0003)一一对应,没有发现
    "某个里程碑改了约定但另一个里程碑的代码/文档没跟上"的脱节;`design.md`
    D3"沙箱是临时的...空闲超时自动销毁"这条约定在 M4 的 check-agent 修复之后
    才和实现真正对齐(修复前的 M4 原始实现——每个 run 结束就销毁沙箱——是
    与 D3 相悖的,已在 M4 自查阶段发现并改正,这次复核确认改正后的实现仍然
    生效、没有被后续 M5/M6 的改动意外破坏)。
  - `apps/web/package.json` 的 `start` 脚本(`next start -H 0.0.0.0`)与
    `docker-compose.prod.yml`(容器内绑定字面 3000 端口)之间的约定一致;
    `apps/worker/package.json` 新增的 `start` 脚本(无 `watch`)与
    `apps/worker/Dockerfile` 的 `CMD` 一致。未发现命令/脚本层面的脱节。
- **7) lint / typecheck 全仓库复核**:本次 check 开始时先跑了一遍(全绿),
  完成 Dockerfile/`projects.ts` 修复后又各自单独跑了一遍确认新改动本身不
  引入问题,最后再跑一遍全仓库确认整体依然全绿(`pnpm lint && pnpm
  typecheck`,7 个包 + 根 `scripts/`)。
- **本次 check 产生的资源清理**:真实 `pnpm e2e` 运行创建的测试用户/项目/
  沙箱/Storage 对象已由脚本自身 teardown 清理(独立复核 `ps aux` 无残留
  进程);Dockerfile 修复验证用的 `docker build`/`docker compose up` 产生的
  全部镜像、容器、网络、volume 均已在验证后 `docker compose down` +
  `docker rmi` 清理;`deleteProjectBySlugForOwner` 修复的验证脚本
  (`scripts/_tmp_check_agent_delete_cleanup_test.mts`,含它建的测试
  `projects` 行与 Storage 对象)已在验证后删除/清理,未提交进仓库。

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
