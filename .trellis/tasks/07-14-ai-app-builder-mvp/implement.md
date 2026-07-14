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
- [ ] packages/sandbox:基于 E2B SDK 封装 create/resume/exec/readFile/writeFile/exposePort/destroy
- [ ] 沙箱模板:node20 + pnpm + 预装模板依赖(加速冷启动)
- [ ] 快照持久化:打包上传/下载解包 项目 tarball ↔ 对象存储
- [ ] 冒烟脚本:创建沙箱 → 解包模板 → pnpm dev → 拿到预览 URL → 销毁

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
