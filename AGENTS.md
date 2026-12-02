# AGENTS

本文件指导自动化助手在 Rule Lens 项目中工作。

开始任务前，必须先阅读并遵循工作区公共规则 [../../AGENTS.md](../../AGENTS.md)，再阅读本文件。以下仅列出项目专属要求。

## 项目入口

- `DESIGN.md`：产品愿景、设计动机、最终体验与成功标准。
- `docs/implementation.md`：Foundry V13（13.351）与 `dfreds-effects-panel`（5.3.0）交互机制、策略边界与验证要点。
- `types/api.d.ts`：公开 API 与内部策略契约类型定义（不进入发行包）。
- `types/foundry.d.ts`：Foundry V13 运行时全局与模块设置边界声明（不进入发行包）。
- `README.md`：项目目录、开发验证命令、打包与部署说明。
- `module/README.md`：最终用户使用说明与行为边界。
- `module/scripts/`：零构建原生 ESM 运行时代码；`module/styles/`：样式；`module/lang/`：中英本地化。
- `tests/`：纯策略测试、`jsdom` DOM 夹具测试与控制器集成测试。

## 领域约束

- **仅限制面板交互，不拦截底层删除**：绝不通过 `preDeleteActiveEffect` 阻断角色卡或自动化模组（DAE、Midi-QOL、Times Up 等）的正常删除流程；必须通过捕获阶段拦截面板右击与净化 `DialogV2` / `SettingsConfig` 界面实现限制。
- **GM 豁免**：遵循 Foundry V13 `User#isGM` 语义，仅对 `!user.isGM` 的非 GM 玩家生效；GM 与副主持人保留完整的原生效果面板能力。
- **保持 DialogV2 提交契约**：隐藏原对话框删除按钮时，须同步将其从 `app.options.buttons`、`app.options.actions` 与可聚焦提交路径移除，避免破坏 Foundry V13 `DialogV2._onSubmit` 或被回车误触发。
- **零硬依赖**：`module/module.json` 不声明 `relationships.requires`；对 `dfreds-effects-panel` 仅做运行时在场检测，缺席时静默旁路。
- **零构建与类型检查**：`module/scripts/*.mjs` 全部保持原生 ESM 与顶部 `// @ts-check`，通过 JSDoc `import('../../types/api.d.ts').TypeName` 引用契约，不在注释中使用 `from '...'`。

## 验证与部署

完整检查与测试命令为 `pnpm run check` 与 `pnpm test`；发行打包命令为 `pnpm run package`。

验证重点覆盖：非 GM 玩家与 GM 权限分界、右键弹窗删除按钮隐藏与回车提交安全、`Shift+右键` 及直接删除捷径的三种降级策略（`disable` / `dialog` / `block`）、物品效果开关尊重、`SettingsConfig` 下拉选项隐藏与重置回退、角色卡删除通道不受影响以及 `dfreds-effects-panel` 缺席时零干扰退化。界面变更在隔离 Foundry V13 实例中验证，不修改正在运行的用户世界。
