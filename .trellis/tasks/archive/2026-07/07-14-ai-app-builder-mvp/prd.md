# AI 应用生成平台 MVP(仿 atoms.dev)

## Goal

搭建一个类似 atoms.dev / Lovable 的 AI 应用生成平台的第一期 MVP:用户用自然语言对话,AI Agent 自动生成 Web 应用代码,在安全沙箱中运行并实时预览,最终一键发布到平台统一域名的子路径下。

本期目标是**跑通核心闭环**:登录 → 新建项目 → 对话生成 → 沙箱运行 → 实时预览 → 迭代修改 → 发布上线。

## Background / Known Context

- 竞品调研:atoms.dev 帮助文档(114 篇)已完整梳理,产品全景 = AI 多 agent 团队 + 项目工作台 + 内置 BaaS(Atoms Cloud)+ 发布分享(App World)+ 增长工具(SEO/Ads)+ credit 计费。
- 本仓库为全新空仓库(仅 .trellis / .claude / AGENTS.md),绿地项目,无历史约束。
- 用户已确认的技术决策(2026-07-14 对话):
  - Agent 编排基于 **Claude Agent SDK**,须支持第三方 Anthropic 兼容端点(**DeepSeek**:`ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic`),供应商做成配置层。
  - 沙箱按 **E2B SDK 协议**编码;起步可用 E2B 云,生产可无缝切换自建 **CubeSandbox**(腾讯云开源,E2B 协议兼容,microVM 隔离)。
  - 应用托管**不用独立子域名**,统一域名子路径 `/apps/{slug}/`;生成的应用必须内置 base path 约定。
  - 生成应用的后端能力直接用 **Supabase**,本期不自建 BaaS。
- **2026-07-15 授权**:用户离线约 10 小时,授权 AI 自主完成 M2-M6 全部实施,遇到问题自行判断,每个里程碑独立提交。明确要求:本次会话只做本机(`localhost`)验证,不购买域名、不配置 Cloudflare Tunnel、不部署云主机;域名/云部署的详细 Runbook 已写入 design.md「阶段二」,留作用户回来后自行执行的后续步骤。

## Requirements

### R1 用户与项目管理
- 用户可注册/登录平台。
- 用户可创建项目(名称 → 自动生成唯一 slug)、查看项目列表、删除项目。
- 新项目从内置模板初始化(Vite + React,预置 `/apps/{slug}/` base path 约定)。

### R2 对话式生成(单 Agent,Engineer 模式)
- 项目工作台左侧为对话区:用户输入需求,Agent 流式返回思考/动作/结果。
- Agent 能在沙箱内创建/修改文件、安装依赖、执行命令、启动 dev server,并自动修复运行报错。
- 对话历史持久化,刷新页面可恢复;一个项目多轮对话持续迭代。
- 模型供应商可配置:Anthropic 官方 或 DeepSeek(Anthropic 兼容端点),按环境变量/配置切换。

### R3 沙箱运行与实时预览
- 每次 agent 运行在隔离沙箱(E2B 协议)中进行;项目文件在运行结束后快照持久化(沙箱本身是临时的)。
- 工作台右侧预览面板:iframe 展示沙箱内 dev server 的实时页面,支持手动刷新。
- 右侧可切换"代码"视图:文件树 + 只读代码查看(高亮)。

### R4 发布
- 用户点击"发布":在沙箱内执行生产构建,产物上传到对象存储,通过平台域名 `/apps/{slug}/` 对外访问。
- 重复发布覆盖为最新版本;发布状态(未发布/已发布/发布中/失败)在 UI 可见。

### R5 用量记录(记账不计费)
- 每次 agent 运行记录:token 用量、时长、沙箱耗时,落库供未来 credit 计费使用。本期不做支付与额度限制。

## Acceptance Criteria

- [ ] 新用户可注册登录,创建项目后 30 秒内进入可对话的工作台。
- [ ] 输入"做一个待办事项应用",Agent 自动生成代码并在预览面板中展示可交互的应用,全程无需人工干预。
- [ ] 继续输入"把主题改成深色",预览随之更新(增量修改,不重建项目)。
- [ ] Agent 遇到构建/运行报错时能自动读取错误并至少尝试一次自修复。
- [ ] 点击发布后,`http://localhost:3000/apps/{slug}/` 可访问,样式资源无 404(本次会话验收范围为本机;公网域名发布见 design.md 阶段二 Runbook,待用户提供域名/云主机后执行)。
- [ ] 关闭浏览器重新打开项目,对话历史与代码完整恢复,可继续迭代。
- [ ] 切换 `MODEL_PROVIDER=deepseek` 后全流程仍可用(供应商配置层生效)。
- [ ] agent_runs 表中每次运行有 token/时长记录。

## Definition of Done

- 核心链路有集成测试或可重复的 E2E 验证脚本;lint / typecheck 绿。
- README 记录本地启动与环境变量清单。
- 发布链路验证过 base path(子路径资源加载)与 SPA 路由回退。

## Out of Scope(本期明确不做)

- 多 Agent Team 模式、@提及、Race 模式、Deep Research(二期)
- App World 广场、Remix、项目公开/私有分享(三期)
- Credit 计费、Stripe 支付、套餐(三期,本期仅记账)
- 自定义域名、独立子域名托管
- SEO 模块、Ads 投放、营销工具(四期)
- GitHub 同步、本地项目导入、文件上传
- 生成移动 App / Next.js SSR 项目(模板仅静态 SPA)
- 代码在线编辑(仅查看;修改一律通过对话)

## Decision(ADR-lite,2026-07-14 用户确认)

- **平台底座 = Supabase 全家桶**:平台登录用 Supabase Auth,业务表用其 Postgres,项目快照与发布产物用其 Storage;与生成应用的 Supabase 集成统一技术栈。
- **沙箱 = E2B 云起步**:注册 e2b.dev 按量付费,最快跑通闭环;代码收敛在 `packages/sandbox` 适配层,生产期可切自建 CubeSandbox。
- **默认模型供应商 = DeepSeek**(用户当前仅有 DeepSeek key):走 Anthropic 兼容端点;供应商配置层保留 anthropic 选项,拿到 key 即可切换。

## Research References

- atoms.dev 帮助中心结构与功能全景(对话内调研,2026-07-14)
- CubeSandbox:github.com/TencentCloud/CubeSandbox —— E2B 协议兼容、microVM、自托管、Apache 2.0
- DeepSeek Anthropic 兼容 API:api-docs.deepseek.com/guides/anthropic_api
