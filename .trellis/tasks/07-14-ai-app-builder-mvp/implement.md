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
- [ ] 对话区:消息发送、SSE 订阅 run 事件、思考/工具调用/结果的流式渲染
- [ ] 预览面板:iframe 加载沙箱预览 URL,刷新按钮,dev server 就绪检测
- [ ] 代码视图:文件树 + 只读高亮查看(从快照/沙箱读取)
- [ ] 对话与运行历史恢复(刷新/重开浏览器)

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
