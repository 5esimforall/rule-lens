# Rule Lens · 规则透镜

面向 Foundry VTT V13（13.351）的只读规则溯源模组。基于 Foundry 原生模型解释 ActiveEffect 修改链与核心异常、Roll 递归词法树与骰面去留、文档有效权限链，以及画布可见性实时判定与跨玩家估算依据。

产品愿景与成功标准见 [DESIGN.md](DESIGN.md)，实现规格与 13.351 源码约束见 [docs/implementation.md](docs/implementation.md)，最终用户操作与边界见 [module/README.md](module/README.md)。

## 目录

- `module/`：可发行的 Foundry V13 模组目录，可安装到 `Data/modules/rule-lens/`。
  - `module/scripts/constants.mjs`：模块标识、`ACTIVE_EFFECT_MODES` 与权限常量标签。
  - `module/scripts/access.mjs`：先于数据抽取执行的信息保密门禁。
  - `module/scripts/effects.mjs`：ActiveEffect 扫描、排序、覆写遮蔽与四类异常检查。
  - `module/scripts/rolls.mjs`：`Roll#terms` 递归词法树拆解、骰面状态与消息标记抽取。
  - `module/scripts/visibility.mjs`：Ownership 权限溯源与画布可见性实时判定 / 模拟估算。
  - `module/scripts/explain.mjs`：Target Ref 归一化、访问门禁调度与快照外框封装。
  - `module/scripts/panel.mjs`：`ApplicationV2` 原生 DOM 解释面板（无 Handlebars）。
  - `module/scripts/main.mjs`：设置菜单、快捷键、原生上下文/标题栏/HUD/场景工具钩子与 `RuleLensApi`。
  - `module/styles/rule-lens.css`、`module/lang/en.json`、`module/lang/cn.json`：主题变量样式与中英本地化。
- `types/`：`api.d.ts` 公开契约与 `foundry.d.ts` 全局边界声明（不进入发行包）。
- `tests/`：`access`、`effects`、`rolls`、`visibility`、`explain` 纯逻辑与 `panel`/`main` 的 `jsdom` 夹具测试。
- `tools/`：`check-lang.mjs`、`check-syntax.mjs`、`package.mjs`；`dist/` 存放发行压缩包，不纳入版本管理。

## 开发与验证

在项目目录运行：

```sh
npm ci
npm run check
npm test
```

- `npm run check`：依次执行 `node tools/check-lang.mjs`（校验 `en.json` / `cn.json` 键集一致且无未用或缺失键）、`node tools/check-syntax.mjs`（对 `module/scripts/` 与 `tools/` 执行 `node --check`）以及 `npm run typecheck`（`tsc --noEmit` 严格静态检查）。
- `npm test`：执行 `node --test tests/*.test.mjs`，覆盖纯领域逻辑测试与 `jsdom` 夹具交互测试。

界面交互可在工作区根目录使用隔离调试器加载测试世界验证（把 `my-test-world` 替换为隔离测试世界 ID）：

```sh
node tools/fvtt-dev.mjs --link rule-lens --world my-test-world
```

## 打包与部署

```sh
npm run package
```

命令执行 `node tools/package.mjs`，仅将 `module/` 打包至 `dist/rule-lens-v0.1.0.zip`，顶层目录为 `rule-lens/`，自动排除 `.DS_Store`、`.claude/`、`types/`、`tests/` 与 `tsconfig.json`。

部署时将压缩包中的 `rule-lens/` 解压到 Foundry 数据目录 `Data/modules/`，重启 Foundry 后在世界的模组管理中启用 **Rule Lens · 规则透镜**。

## 边界

Rule Lens 保持零硬依赖与全只读语义：不替换系统衍生计算，不自动增删或修改文档、效果与聊天消息，也不在世界配置中持久化解释历史。与相邻模组联动仅通过运行时探测实现，缺席时静默降级为独立视图。
