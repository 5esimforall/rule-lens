# Rule Lens 实现说明

本文记录 Rule Lens 新版本的实现架构、Foundry V13（13.351）与 `dfreds-effects-panel`（5.3.0）的源码约束、DOM 净化要点及验证范围；产品愿景见 [../DESIGN.md](../DESIGN.md)。

## 1. 上游机制与核心约束

### 1.1 `dfreds-effects-panel` 5.3.0 右上角删除路径

`dfreds-effects-panel` 在画布右上角渲染 `#effects-panel`，每个效果图标位于 `.effect-item[data-effect-id] > .effect-icon-container`，其删除逻辑全部由图标上的 `contextmenu` 冒泡监听器驱动：

1. 先检查 `game.user.role < allowRightClick`；未达门槛时直接返回。
2. 依据效果是否为临时效果（`effect.isTemporary`）与是否按住 `Shift` 键，读取对应客户端设置：
   - `temporaryEffectsRightClickBehavior`（默认 `"dialog"`）
   - `temporaryEffectsShiftRightClickBehavior`（默认 `"delete"`）
   - `passiveEffectsRightClickBehavior`（默认 `"disable"`）
   - `passiveEffectsShiftRightClickBehavior`（默认 `"disable"`）
3. 若效果父级为 `Item` 且客户端 `allowRightClickingItemEffects` 为假，弹出警告并返回，不执行删除或禁用。
4. 若匹配到的行为是 `"dialog"`，调用 `foundry.applications.api.DialogV2.wait` 打开“删除或禁用效果”对话框，按钮顺序为 `delete`（首位，Foundry V13 默认赋予 `autofocus`）与 `disable`。
5. 若匹配到的行为是 `"delete"`，不弹窗直接调用 `await effect.delete()` 并刷新面板。

### 1.2 Foundry V13 `DialogV2` 与 `SettingsConfig` 约束

| 约束 | 13.351 源码依据 | 实现对策 |
| --- | --- | --- |
| `DialogV2._onSubmit` 遍访 `options.buttons` | `client/applications/api/dialog.mjs`：`for (const action of Object.keys(this.options.buttons))` 查找 `button[data-action="${action}"]` 并访问 `.disabled` | 删除操作从 `app.options.buttons` 与 `app.options.actions` 同步移除，同时保留隐藏且 `disabled = true`、`type = "button"`、`tabIndex = -1` 的 DOM 节点，避免空引用异常或键盘回车误提交 |
| 首个按钮自动获焦 | `DialogV2._renderButtons()` 在无显式 `default: true` 时给索引 `0` 的按钮加 `autofocus` | 将 `disable` 按钮标记为 `default: true`、赋予 `autofocus` 并主动聚焦，同时移除 `delete` 按钮的 `autofocus` |
| `SettingsConfig` 重置默认值 | `client/applications/settings/config.mjs`：`resetDefaults` 直接写回 `input.value` 并触发 `change` 事件 | 为 `dfreds-effects-panel` 四个行为下拉框隐藏并禁用 `option[value="delete"]`，在渲染时及 `change` 事件中把 `"delete"` 收敛为非删除默认值 |
| GM 身份定义 | `common/documents/user.mjs`：`User#isGM` 返回 `this.hasRole(CONST.USER_ROLES.ASSISTANT)` | 通过 `!user.isGM` 统一判定受限玩家，主持人与副主持人均完全放行 |

## 2. 模块结构

```text
projects/rule-lens/
  AGENTS.md  DESIGN.md  README.md  package.json  tsconfig.json
  docs/implementation.md
  types/
    api.d.ts        公开状态接口与策略/DOM 内部类型契约
    foundry.d.ts    ModuleConfig 与 SettingConfig 类型扩充
  module/
    module.json  README.md
    scripts/
      constants.mjs 模块标识、设置键名、行为枚举与选择器常量
      policy.mjs    纯逻辑：用户身份判定、右键行为决策、上下文时效与设置回退
      dom.mjs       纯逻辑：DialogV2 识别与安全净化、SettingsConfig 下拉净化
      main.mjs      世界设置注册、document capture 右键拦截、Hooks 调度与 API 暴露
    styles/rule-lens.css
    lang/en.json  lang/cn.json
  tests/
    policy.test.mjs 纯策略单测
    dom.test.mjs    jsdom 对话框与设置面板夹具测试
    main.test.mjs   完整控制器与生命周期集成测试
  tools/
    check-lang.mjs  check-syntax.mjs  package.mjs
```

## 3. 执行链路

1. **世界设置注册（`init`）**：注册 `rule-lens.restrictPlayerPanelDelete`（世界级开关，默认 `true`）与 `rule-lens.directDeleteAction`（世界级选项：`"disable"` / `"dialog"` / `"block"`，默认 `"disable"`）。
2. **捕获阶段右键监听（`ready`）**：在 `document` 上以 `{ capture: true }` 注册 `contextmenu` 监听，早于 `dfreds-effects-panel` 的元素级冒泡监听器执行：
   - 若策略未启用、面板未激活或当前用户为 GM，则直接返回。
   - 仅命中 `#effects-panel .effect-icon-container` 时解析目标效果；角色卡等外部元素完全不处理。
   - 若目标权限不足或是不允许右键的物品效果，放行给 `dfreds-effects-panel` 自身处理。
   - 若有效行为为 `"dialog"`，记录短期 `pendingContext`（包含 `effectId`、`effectName`、`disabled` 与时间戳）并放行弹出原生对话框。
   - 若有效行为为 `"delete"`，立即 `preventDefault()` + `stopImmediatePropagation()` 阻断删除，按 `directDeleteAction` 执行切换禁用、弹出仅禁用对话框或警告拦截。
3. **对话框净化（`renderDialogV2`）**：仅当窗口同时具备 `delete` + `disable` 双按钮且匹配新鲜 `pendingContext` 或 `EffectsPanel.DeleteOrDisableEffect` 标题时触发净化，避免误伤角色卡确认框。
4. **设置界面净化（`renderSettingsConfig`）**：对非 GM 玩家隐藏 `dfreds-effects-panel` 四个行为下拉中的 `delete` 选项并插入提示条。

## 4. 验证覆盖

- `tests/policy.test.mjs`：验证 `isRestrictedUser`、`shouldEnforcePolicy`、`resolveBehaviorSettingKey`、`resolveRightClickDecision`、`isFreshPendingContext` 与 `resolveSettingsFallbackBehavior` 的全部边界与拒绝条件。
- `tests/dom.test.mjs`：在 `jsdom` 中验证对话框精准识别（排除 `yes`/`no` 角色卡确认框与三按钮对话框）、隐藏与停用 `delete` 按钮、模拟 Foundry V13 `DialogV2._onSubmit` 循环、XSS 文本转义、`autofocus` 转移、`SettingsConfig` 下拉禁用与重置纠偏以及重复渲染幂等性。
- `tests/main.test.mjs`：在 `jsdom` 中端到端验证设置注册、只读 `api.getPolicyState()`（无遗留 `open`/`explain` 接口）、普通右键对话框守卫、`Shift+右键` 三种拦截策略、物品效果放行、GM/停用旁路、角色卡右键放行以及设置页净化。
