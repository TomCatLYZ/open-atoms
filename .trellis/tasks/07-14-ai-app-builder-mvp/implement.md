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
- [ ] BullMQ 队列 + worker 进程骨架;run 状态机(queued→running→done/failed/cancelled)
- [ ] Claude Agent SDK 集成:供应商配置层(anthropic/deepseek)、系统提示(模板约定 + base path 规则 + 自修复策略)
- [ ] Agent 工具桥:文件读写/命令执行映射到沙箱;单 run 步数/超时硬限制
- [ ] run_events 落库 + Redis pub/sub 事件发布;token/时长记账写 agent_runs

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
