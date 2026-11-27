# AGENTS

本文件指导自动化助手在 Rule Lens 项目中工作。

开始任务前，必须先阅读并遵循工作区公共规则 [../../AGENTS.md](../../AGENTS.md)，再阅读本文件。以下仅列出项目专属要求。

## 项目入口

- `DESIGN.md`：产品愿景、设计动机、最终体验与成功标准。
- `docs/implementation.md`：Foundry V13（13.351）核心约束、数据模型、权限门禁与测试范围。
- `types/api.d.ts`：公开 API、Target Ref 与快照外框类型定义（不进入发行包）。
- `types/foundry.d.ts`：Foundry V13 运行时全局边界声明（不进入发行包）。
- `README.md`：项目目录、开发验证命令、打包与部署说明。
- `module/README.md`：最终用户使用说明与行为边界。
- `module/scripts/`：零构建原生 ESM 运行时代码；`module/styles/`：样式；`module/lang/`：中英本地化。
- `tests/`：纯逻辑测试与 `jsdom` 界面夹具测试。

## 领域约束

- **门禁优先**：所有解释请求在读取敏感属性、`rolls`、`flags` 或隐藏棋子信息之前必须先通过 `access.mjs` 的 `checkAccess`。
- **零硬依赖**：`module/module.json` 不声明 `relationships.requires`；对 `chat-lens`、`event-trace`、`runtime-monitor`、`truesight`、`sidebar-layout` 仅在操作时做只读运行时检测。
- **零构建与类型检查**：`module/scripts/*.mjs` 全部保持原生 ESM 与顶部 `// @ts-check`，通过 JSDoc `import('../../types/api.d.ts').TypeName` 引用契约，不在注释中使用 `from '...'`。
- **只读与不持久化**：不修改文档数据，不自动清理效果，不向世界数据库持久化解释记录。

## 验证与部署

完整检查与测试命令为 `npm run check` 与 `npm test`；发行打包命令为 `npm run package`。

验证重点覆盖：权限门禁与保密边界、ActiveEffect 优先级与四类核心异常、Roll 递归词法树拆解、Ownership 与画布可见性链路（含 `exact` / `estimated` 区分）、对端模组在场与缺席降级。界面变更在隔离 Foundry V13 实例中验证，不修改正在运行的用户世界。
