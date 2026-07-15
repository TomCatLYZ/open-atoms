# Journal - junliang (Part 1)

> AI development session journal
> Started: 2026-07-14

---



## Session 1: AI 应用生成平台 MVP:核心闭环 M1-M6 全部完成(本地验证)

**Date**: 2026-07-15
**Task**: AI 应用生成平台 MVP:核心闭环 M1-M6 全部完成(本地验证)
**Branch**: `master`

### Summary

实现仿 atoms.dev 的 AI 应用生成平台 MVP 核心闭环:E2B 沙箱适配 + Claude Agent SDK(DeepSeek 供应商)+ 工作台 UI(SSE 流式对话/预览/代码查看)+ 子路径发布链路 + Docker 打包。真实端到端验证(非 mock)通过全部 8 条 PRD 验收标准。过程中发现并修复多个真实 bug:M1 slug 竞态死代码、M2 沙箱文件覆写 500、M4 沙箱生命周期违背设计导致预览秒挂、M5 跨项目路径穿越(未授权可读取其他项目文件)、M5 发布并发竞态死代码、M6 容器 root 运行、M6 删除项目导致 Storage 永久泄漏。域名/Cloudflare/云主机部署按用户要求本次不执行,留待用户提供域名后按 design.md 阶段二 Runbook 执行。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `2d4809e` | (see git log) |
| `d7abceb` | (see git log) |
| `f76eab1` | (see git log) |
| `568db10` | (see git log) |
| `74ba793` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 2: 本地开发脚本 + Trellis 归档工具 bug 修复

**Date**: 2026-07-15
**Task**: 本地开发脚本 + Trellis 归档工具 bug 修复
**Branch**: `master`

### Summary

新增 pnpm dev:all(scripts/dev-local.sh)一键启动本地开发环境(检测/启动 Redis、跑迁移、同时起 web+worker),方便用户在浏览器里手动测试验证产品。归档 07-14-ai-app-builder-mvp 和 00-bootstrap-guidelines 两个任务时,发现 task.py archive 的自动提交逻辑有真实 bug:safe_archive_paths_to_add() 用 tasks_dir.iterdir() 扫描要 git add 的路径,但源任务目录在这一步之前已经被 shutil.move 移走,导致永远发现不了、删除永远没被提交进 archive commit(连续两次归档都需要手动补一次删除提交)。已修复:显式把刚归档的任务名传进去并加入路径列表,用真实的 create→commit→archive 全流程验证过,现在归档能一次性产生干净的 rename commit。

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `5e3afef` | (see git log) |
| `da7c026` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete


## Session 3: Claude Code and Trellis workflow tooling

**Date**: 2026-07-15
**Task**: Claude Code and Trellis workflow tooling
**Branch**: `master`

### Summary

Tracked project-level Claude Code and Trellis workflow tooling, including agent definitions, hooks, commands, skills, and repository instructions.

### Main Changes

(Add details)

### Git Commits

| Hash | Message |
|------|---------|
| `d38062e` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete
