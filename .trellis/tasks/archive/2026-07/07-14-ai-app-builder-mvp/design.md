# 技术设计:AI 应用生成平台 MVP

## 总体架构

```
┌──────────────────────────────────────────────────────────┐
│  Next.js 平台应用 (apps/web)                              │
│  ├─ 前端:登录 / 项目列表 / 工作台(对话+预览+代码)      │
│  ├─ API Routes:项目 CRUD、对话消息、发布触发             │
│  ├─ SSE 端点:/api/runs/{id}/events(agent 事件流)       │
│  └─ /apps/[slug]/* 路由:代理已发布应用的静态产物          │
└───────────────┬──────────────────────────────────────────┘
                │ 入队 (BullMQ / Redis)
┌───────────────▼──────────────────────────────────────────┐
│  Agent Worker (apps/worker, Node 常驻进程)                │
│  ├─ Claude Agent SDK 会话(供应商配置层)                  │
│  ├─ 工具桥:文件读写/命令执行 → E2B SDK → 沙箱            │
│  ├─ 事件发布:Redis pub/sub → SSE                         │
│  └─ 运行结束:项目文件快照 → 对象存储                     │
└───────────────┬──────────────────────────────────────────┘
                │ E2B 协议 (HTTPS)
┌───────────────▼──────────────────────────────────────────┐
│  沙箱层:E2B 云(起步)/ 自建 CubeSandbox(可切换)        │
│  └─ 每项目运行时沙箱:node + pnpm,dev server 端口对外     │
└──────────────────────────────────────────────────────────┘
        平台数据:Postgres(users/projects/messages/runs/deployments)
        对象存储:项目快照 tarball + 发布产物 dist
```

## 关键设计决策

### D1 Agent 运行为什么放独立 Worker 而不是 API Route
Agent 一次运行可达数分钟,Next.js API 路由不适合长任务。Worker 消费 Redis 队列,进度经 pub/sub 转 SSE 推给前端;天然支持横向扩容与运行取消。

### D2 供应商配置层(Anthropic / DeepSeek)
Claude Agent SDK 通过每会话 `options.env` 注入:

```ts
const PROVIDERS = {
  anthropic: { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY },
  deepseek: {
    ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
    ANTHROPIC_AUTH_TOKEN: env.DEEPSEEK_API_KEY,
  },
} // MODEL_PROVIDER 选择,模型名走映射(deepseek: opus→v4-pro, sonnet→v4-flash)
```

系统提示固定注入项目约定:技术栈模板、base path 规则、Supabase 接入方式、错误自修复策略。

### D3 沙箱生命周期与文件持久化
- 沙箱是**临时的**:每次 agent 运行(或工作台会话)按需创建/恢复,空闲超时自动销毁。
- 权威代码状态 = 对象存储中的项目快照 tarball(每次运行成功后覆盖上传,保留最近 N 版)。
- 运行开始:创建沙箱 → 解包快照 → `pnpm install`(利用沙箱模板预装依赖缓存加速)→ agent 开始工作。
- E2B SDK 编码,底层 URL 可指向 CubeSandbox(其 CubeAPI/CubeProxy 兼容 E2B 协议),切换点集中在 `packages/sandbox` 一个适配模块内。

### D4 预览链路
沙箱内 `pnpm dev --port 3000` → E2B 提供该端口的公网 host URL → 前端 iframe 直连(`sandbox=allow-scripts allow-same-origin allow-forms`)。预览域名与平台域名不同源,天然隔离。

### D5 发布链路与子路径托管
1. Worker 在沙箱内执行 `pnpm build`(模板已固定 `base: "/apps/{slug}/"`)。
2. `dist/` 上传对象存储 `deployments/{projectId}/{version}/`。
3. 平台 `/apps/[slug]/[...path]` 路由按 slug 查最新 deployment,流式回源存储(带 CDN 缓存头);无匹配文件时回退 `index.html`(SPA 路由)。

**安全边界(同源风险缓解)**:发布产物与主站同源,MVP 阶段接受此风险,缓解措施:平台会话 cookie `HttpOnly + SameSite=Lax`、路径限定 `Path=/`外的敏感接口二次校验、发布页面注入严格 CSP;中期迁移到独立托管域名(设计上 deployment 表已带 version,迁移仅改回源路由)。

### D6 生成应用模板(Vite + React)
`templates/vite-react/`:预置 Tailwind、React Router(basename 注入)、Supabase client 骨架(环境变量占位)、`vite.config.ts` 从 `APP_BASE` 读 base。Agent 系统提示中声明"不得修改 base 配置"。

## 数据模型(Postgres)

```
users        (id, email, name, created_at)              -- 或由 Supabase Auth 托管
projects     (id, owner_id, name, slug UNIQUE, status, snapshot_key, created_at)
messages     (id, project_id, role, content, created_at)
agent_runs   (id, project_id, trigger_message_id, status[queued|running|done|failed|cancelled],
              provider, model, input_tokens, output_tokens, duration_ms, sandbox_ms,
              error, created_at, finished_at)
run_events   (id, run_id, seq, type[thought|tool_use|tool_result|error|done], payload JSONB)
deployments  (id, project_id, version, storage_prefix, status, published_at)
```

## 仓库结构(pnpm monorepo)

```
apps/web        Next.js 平台(UI + API + 发布回源)
apps/worker     Agent worker(BullMQ 消费者 + Claude Agent SDK)
packages/db     schema + 迁移(Drizzle)
packages/sandbox  E2B 协议适配层(唯一沙箱切换点)
packages/shared 事件协议 / 类型
templates/vite-react  生成应用模板
```

## 兼容性与演进预留

- 多 agent(二期):Claude Agent SDK subagent 机制,worker 侧无需重构。
- Race 模式:同一 message 派生多 run,`agent_runs.provider/model` 已支持。
- 独立托管域名迁移:仅改 `/apps` 回源路由与模板 base 注入。
- CubeSandbox 切换:`packages/sandbox` 内改 base URL + API key。

## Rollout / Rollback

### 部署架构 —— 阶段一:MVP 开发/自测(2026-07-14 确认,当前采用)

```
Cloudflare(免费档:DNS 代理 + CDN + 自动 SSL + Tunnel,平台域名挂在这里)
        │  cloudflared 出站隧道(无需公网 IP / 端口转发)
        ▼
本地开发机(junliang 本机,docker-compose)
  ├─ apps/web(Next.js)
  ├─ apps/worker(BullMQ 消费者 + Claude Agent SDK)
  └─ redis
        │
        ▼
Supabase(Postgres/Auth/Storage) + E2B(沙箱)
```

- **不用云主机**,直接用本地开发机跑 docker-compose,`cloudflared` 建立出站隧道把 Cloudflare 上的平台域名请求转发到本机。Tunnel 基础功能永久免费、无使用量限制,且本机不需要公网 IP/端口转发(天然绕开国内宽带 CGNAT 无公网 IP 的问题)。
- **风险已知**:大陆网络访问 Cloudflare 边缘节点存在 GFW 干扰(间歇性超时、绕行远端节点),自测时可能遇到偶发卡顿,非 100% 稳定。仅用于开发验证阶段,不承诺对外可用性。
- **安全边界**:真正执行 AI 生成的不可信代码始终在 E2B 远程沙箱运行,与 apps/web、apps/worker 部署在哪里无关;本机暴露的只是控制面(UI/API/队列),风险低于"本机直接跑不可信代码"。
- 此阶段不需要 ICP 备案(严格合规意义上,备案义务与"服务器物理位于大陆"绑定,本机若在大陆本质上仍应备案,但作为个人开发验证、非对外商用,先跳过,进入正式对外阶段前需重新评估)。

### 部署架构 —— 阶段二:正式对外(待启动,预留)

```
Cloudflare(DNS 代理 + CDN + 自动 SSL)
        │
        ▼
腾讯云香港区主机(docker-compose,免费试用起步,到期转付费/迁移)
        │
        ▼
Supabase + E2B
```

- 迁移触发条件:需要稳定 7x24 对外可用性、给其他用户/同事访问时。
- 选腾讯云(而非 Oracle/GCP 海外免费机)是为了和后期 **CubeSandbox 自建**(design.md D3,腾讯云开源、E2B 协议兼容)保持同一云厂商生态。
- 选香港区而非大陆区是为了规避 ICP 备案(大陆节点 + 自有域名对外必须先完成备案,15-20 个工作日,审核期间不得上线)。
- 迁移成本低:数据层(Supabase)和沙箱层(E2B)与主机解耦,迁移只需在新主机上重新 `docker-compose up`,不涉及数据丢失,只需切换 Cloudflare Tunnel 的出口目标或改回传统 DNS A 记录。
- **域名获取(2026-07-15 补充调研,执行时二选一)**:
  1. 免费:申请 [eu.org](https://nic.eu.org/)(永久免费,人工审核,拿到后设置 NS 记录委托给 Cloudflare 分配的两个 NS,变成真正的 Cloudflare Zone,支持具名 Tunnel 全部功能含 SSE)。缺点是审核不是即时的。
  2. 近乎免费:促销价新顶级域名(如 `.xyz`/`.top` 首年常见 $1-3),当天可用,零等待。
  - 两者都需要人工在 Cloudflare/域名注册商控制台完成购买/申请与支付,AI 不能代为操作(需要真实身份信息或支付方式)。
- Quick Tunnel(`trycloudflare.com`)不适合作为阶段二方案:不支持 SSE、200 并发上限,官方定位仅为"5 分钟演示",与本项目核心的对话流式体验(D1/D4 依赖 SSE)冲突。

### 阶段二部署 Runbook(执行时照此操作,当前会话不执行)

1. **主机准备**:腾讯云控制台申请香港区轻量应用服务器免费试用(个人新用户 1 个月,2核2G/3M带宽/200GB月流量),系统选 Ubuntu 22.04+,装 Docker + Docker Compose v2。
2. **域名接入**:按上面"域名获取"任一方案拿到域名后,在 Cloudflare 加为 Zone(改 NS 或直接在 Cloudflare 购买则自动是 Zone)。
3. **代码部署**:`git clone` 本仓库到主机,复制 `.env.example` 为 `.env` 并填入生产凭据(Supabase/E2B/DeepSeek,与本地开发环境凭据分离,不要复用同一 Supabase 项目——建议为阶段二单独建一个 Supabase 项目,或至少确认迁移已在生产项目上跑过)。
4. **启动服务**:`docker-compose -f docker-compose.prod.yml up -d`(见 M6 产出的 compose 文件;镜像内以非 root 用户 `node`(uid 1000)运行,`Dockerfile` 里 `WORKDIR` 建目录后需要显式 `chown`,`COPY --chown` 不会重新 chown 一个已存在的目录项,踩过这个坑,细节见 implement.md M6 记录)。
5. **DNS + Tunnel**:主机上 `cloudflared tunnel login` → `cloudflared tunnel create atoms-prod` → `cloudflared tunnel route dns atoms-prod <domain>` → 配置 `ingress` 指向本机 `apps/web` 监听端口 → `cloudflared service install` 常驻。
6. **验证**:公网域名访问登录/建项目/对话生成/预览/发布全流程,确认 SSE 正常(浏览器 Network 面板看 `/api/runs/*/events` 是 `eventsource` 类型且持续接收)。
7. **回滚**:任何阶段失败,`docker-compose down`,本机(阶段一)方案不受影响,可继续用本机验证。

### 通用

- 发布产物按 version 存储,不可变;应用回滚 = deployment 指针切回旧 version。
- 风险项:E2B/模型 API 成本失控 → agent_runs 记账 + 单 run 最大步数/超时硬限制(默认 50 步 / 10 分钟)。

### 本次会话的执行范围(2026-07-15)

用户明确要求:本次会话只做**本地验证**(`localhost`),不购买域名、不配置 Cloudflare Tunnel、不部署到腾讯云。M6 的 docker-compose 产物按"阶段二可执行"标准准备(即写好、可直接照 Runbook 部署),但不实际连接远程主机执行部署动作。域名/Tunnel/云主机的实际执行是明确的后续步骤,需要用户本人操作购买/申请(身份信息、支付方式)。

## 已确认选型(2026-07-14)

1. **平台 Auth+DB+存储:Supabase 全家桶**。Next.js 用 `@supabase/ssr` 做会话;Drizzle 直连 Supabase Postgres 管理业务表迁移;Storage 两个 bucket:`snapshots`(项目 tarball,私有)与 `deployments`(发布产物,经平台回源路由公开)。Worker 用 service role key 访问。
2. **沙箱:E2B 云**(`E2B_API_KEY`),适配层 `packages/sandbox` 预留 base URL 覆写以切 CubeSandbox。
3. **默认供应商:DeepSeek**(`MODEL_PROVIDER=deepseek`,模型映射 opus→deepseek-v4-pro / sonnet→deepseek-v4-flash);anthropic 配置保留待 key。
4. **部署(阶段一,当前采用):本地开发机 + Cloudflare Tunnel**(免费、无需公网 IP)。已知风险:大陆访问 Cloudflare 存在 GFW 干扰,仅用于开发自测,不承诺对外可用性。
5. **部署(阶段二,预留):腾讯云香港区免费试用**(docker-compose:web+worker+redis)+ **Cloudflare 免费档**(DNS/CDN/SSL)。触发条件:需要稳定对外可用性时启动迁移。原因:免 ICP 备案、与 CubeSandbox 未来自建同厂商生态。
