# Rule Lens · 规则透镜

面向 Foundry VTT V13（13.351）的右上角效果面板玩家交互管理模组。对非 GM 玩家隐藏 `dfreds-effects-panel`（右上角 DAE / ActiveEffect 面板）中的删除入口并拦截直接删除捷径，只允许在此启用或禁用效果；如需彻底删除效果，须前往角色卡取消或删除。

产品愿景与成功标准见 [DESIGN.md](DESIGN.md)，实现规格与交互细节见 [docs/implementation.md](docs/implementation.md)，最终用户操作说明见 [module/README.md](module/README.md)。

## 目录

- `module/`：可发行的 Foundry V13 模组目录，可安装到 `Data/modules/rule-lens/`。
  - `module/scripts/constants.mjs`：模块标识、设置键名、选择器和行为常量。
  - `module/scripts/policy.mjs`：纯逻辑：用户身份判定、右键拦截决策与设置回退映射。
  - `module/scripts/dom.mjs`：纯逻辑：`DialogV2` 删除按钮隐藏与 `SettingsConfig` 下拉净化。
  - `module/scripts/main.mjs`：世界设置注册、捕获阶段右键监听、Foundry 钩子接入与只读状态 API。
  - `module/styles/rule-lens.css`、`module/lang/en.json`、`module/lang/cn.json`：样式与中英本地化。
- `types/`：`api.d.ts` 契约声明与 `foundry.d.ts` Foundry V13 模块设置类型扩充（不进入发行包）。
- `tests/`：`policy`、`dom` 与 `main` 控制器的自动化单测和 `jsdom` 夹具测试。
- `tools/`：`check-lang.mjs`、`check-syntax.mjs`、`package.mjs`；`dist/` 存放发行压缩包，不纳入版本管理。

## 开发与验证

在项目目录运行：

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
```

- `pnpm run check`：依次执行 `node tools/check-lang.mjs`（校验 `en.json` / `cn.json` 键集一致且无未用或缺失键）、`node tools/check-syntax.mjs`（对 `module/scripts/` 与 `tools/` 执行 `node --check`）以及 `tsc --noEmit` 严格静态检查。
- `pnpm test`：执行 `node --test tests/*.test.mjs`，覆盖策略纯逻辑、`jsdom` 对话框/设置净化与控制器交互测试。

界面交互可在工作区根目录使用隔离调试器加载测试世界验证（把 `my-test-world` 替换为隔离测试世界 ID）：

```sh
node tools/fvtt-dev.mjs --link rule-lens --world my-test-world
```

## 打包与部署

```sh
pnpm run package
```

命令执行 `node tools/package.mjs`，仅将 `module/` 打包至 `dist/rule-lens-v<version>.zip`，顶层目录为 `rule-lens/`，自动排除 `.DS_Store`、`.claude/`、`types/`、`tests/` 与 `tsconfig.json`。

部署时可在工作区根目录使用 `node tools/fvtt-deploy.mjs rule-lens --check` 校验并部署，或将压缩包中的 `rule-lens/` 解压到 Foundry 数据目录 `Data/modules/` 后重启 Foundry 并启用模组。

## 边界

Rule Lens 不声明对 `dfreds-effects-panel` 或 `dae` 的硬依赖，也不拦截 `preDeleteActiveEffect`。玩家在角色卡上的删除行为、GM 在右上角的删除行为以及 DAE/Times Up 等自动化到期删除均保持原样。
