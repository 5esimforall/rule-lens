# Rule Lens 实现说明

本文规定实现结构、数据模型、权限门禁、原生约束与验证要求；产品愿景见 [../DESIGN.md](../DESIGN.md)。
目标平台为 Foundry VTT V13，源码依据为 13.351（`client/documents/actor.mjs`、`client/documents/active-effect.mjs`、`common/documents/active-effect.mjs`、`common/data/fields.mjs`、`common/constants.mjs`、`client/dice/roll.mjs`、`client/dice/terms/*.mjs`、`client/documents/chat-message.mjs`、`common/abstract/document.mjs`、`client/documents/abstract/client-document.mjs`、`client/applications/apps/document-ownership.mjs`、`client/documents/collections/compendium-collection.mjs`、`client/canvas/groups/visibility.mjs`、`client/canvas/placeables/token.mjs`、`client/canvas/perception/detection-mode.mjs`）。

## 1. 原生 Foundry 13.351 核心约束

Rule Lens 只做只读解释，不改写 Foundry 核心数据准备、掷骰求值与画布渲染管线。以下 13.351 源码事实决定了各解释模型的边界：

### 1.1 ActiveEffect 作用顺序、优先级与生命周期

| 约束 | 13.351 源码依据 | 实现规则 |
| --- | --- | --- |
| 适用集合包含物品转移效果 | `Actor#allApplicableEffects()`（`client/documents/actor.mjs`）：先遍历 `this.effects`；当 `!CONFIG.ActiveEffect.legacyTransferral`（V13 默认 `false`）时继续遍历 `this.items` 中 `effect.transfer === true` 的效果 | 溯源同时扫描 `actor.effects` 与 `item.effects`（`transfer` 为真），并标记所属物品与宿主 |
| 生效门控由禁用与系统抑制共同决定 | `ActiveEffect#active`（`client/documents/active-effect.mjs`）定义为 `!this.disabled && !this.isSuppressed`；`isSuppressed` 委派 `this.system.isSuppressed ?? false`；`Actor#appliedEffects` 仅返回 `effect.active` | 对 `disabled` 与 `isSuppressed` 分别归类原因，不硬编码特定系统的抑制条件 |
| 优先级缺省按 `mode * 10` 排序 | `Actor#applyActiveEffects()`（`client/documents/actor.mjs`）取 `c.priority ?? (c.mode * 10)` 后按 `a.priority - b.priority` 升序应用；`CONST.ACTIVE_EFFECT_MODES`（`common/constants.mjs`）：`CUSTOM=0`、`MULTIPLY=1`、`ADD=2`、`DOWNGRADE=3`、`UPGRADE=4`、`OVERRIDE=5` | 展平所有相关变更时复现同一排序键（显式 `priority` 优先，缺省取 `mode * 10`） |
| 核心应用与自定义模式分离 | `ActiveEffect#apply`（`client/documents/active-effect.mjs`）优先走 `DataField#applyChange`（`common/data/fields.mjs`），否则走 `_applyLegacy`；`CUSTOM` 触发 `Hooks.call("applyActiveEffect", ...)`；最终写入 `actor.overrides` | `CUSTOM` 标为由系统/模组运行时接管；`OVERRIDE` 被更高优先级同类覆写或后续覆写替换时标记 `overridden` |
| 基础源值与终值存在中间阶段 | `ClientDocumentMixin#prepareData()` 按 `prepareBaseData` → `prepareEmbeddedDocuments`（含 `applyActiveEffects`）→ `prepareDerivedData` 执行 | 同时展示 `foundry.utils.getProperty(doc._source, key)`、`actor.overrides` 落值与当前终值，提示可能存在未在 `_source` 中体现的中间衍生逻辑 |
| `origin` 同步解析会漏掉合集文档 | `ActiveEffect#sourceName`（`client/documents/active-effect.mjs`）使用 `foundry.utils.fromUuidSync(this.origin)`，指向合集时返回 `"Unknown"` | 孤立 `origin` 检查先以 `fromUuidSync` 判断本地文档，若不可同步解析再按需调用 `fromUuid(origin)` 确认，不误报合集条目为孤立 |
| 持续时间由 `prepareDerivedData` 懒算 | `ActiveEffect#updateDuration()` 与 `_prepareDuration()` 依据 `game.time.worldTime`（秒）或 `game.combat`（轮/回合）计算 `remaining` | 当 `duration.type !== "none"` 且 `remaining <= 0` 时只读标为过期残留；仅在 `effect.active` 或未清除时提示 |

### 1.2 Roll 词法树与消息标记

| 约束 | 13.351 源码依据 | 实现规则 |
| --- | --- | --- |
| 聊天掷骰是还原后的 `Roll` 数组 | `ChatMessage#prepareDerivedData()`（`client/documents/chat-message.mjs`）通过 `Roll.fromData()` 还原 `this.rolls` | 拆解对象支持指定 `rollIndex`（默认 `0`）并允许在多组掷骰间切换 |
| `Roll#terms` 是递归词法树 | `client/dice/terms/*.mjs`：`ParentheticalTerm#roll`、`PoolTerm#rolls` 与 `PoolTerm#results`、`FunctionTerm#rolls` 与 `result`、`DiceTerm#_number`/`_faces` 亦可为 `Roll` | 拆解器必须递归展开嵌套 `Roll`，不能假定 `roll.terms` 只有一层 `Die` |
| 每颗骰子结果以 `active` 与修饰标记记录 | `DiceTerm#total` 仅汇总 `r.active` 的 `r.count ?? r.result`；`Die` 修饰器写入 `discarded`、`rerolled`、`exploded`、`success`、`failure`、`count` | 逐颗展示原始点面与全部状态标记；对 `Coin`、`FateDie` 沿用通用 `getResultLabel` 语义或中性符号 |
| 核心不保存通用“加值来源文档”字段 | `RollTerm` 只内置 `options.flavor`；`Roll` 只内置 `options`；模组通常向 `ChatMessage#flags.<scope>` 写附加标记 | 如实展示 `term.flavor`、`roll.options` 与 `Object.keys(message.flags)` 命名空间，不猜测或硬编码系统内部 `flags` 公式 |

### 1.3 文档 Ownership 与层级继承

| 约束 | 13.351 源码依据 | 实现规则 |
| --- | --- | --- |
| GM 与封禁用户优先于文档配置 | `Document#testUserPermission(user, permission, {exact})`（`common/abstract/document.mjs`）：`user.isGM` 恒为 `OWNER (3)`，`user.isBanned` 恒为 `NONE (0)`，其余走 `getUserLevel(user)` | 权限溯源先判 `isGM` 与 `isBanned`，再走 `getUserLevel` 链 |
| 文档自身与父级继承规则 | `Document#getUserLevel(user)`：先查 `this.pack` 的 `CompendiumCollection#getUserLevel`（按 `USER_ROLES` 取最大角色权限，`JournalEntry` 在 `LIMITED` 合集升为 `OBSERVER`）；再查 `this.ownership[user.id] ?? this.ownership.default ?? NONE`；若为 `INHERIT (-1)` 则委托 `this.parent.getUserLevel(user)` | 精确还原判断命中层；同时覆盖特例委托：`Item`/`ActiveEffect` 委托 `parent`、`TokenDocument` 优先委托 `actor`、`Combatant` 优先委托 `actor`、`Note` 优先委托 `page`/`entry` |
| **文件夹在运行时不参与动态继承** | `BaseFolder.defineSchema()`（`common/documents/folder.mjs`）无 `ownership` 字段；`DocumentOwnershipConfig.#onSubmitForm`（`client/applications/apps/document-ownership.mjs`）在目录右键配置文件夹权限时，实际是一次性对 `folder.contents` 执行 `cls.updateDocuments` | 若文档位于文件夹中，溯源以文档自身真实 `ownership` 为准，并在说明区明确提示“Foundry 文件夹仅支持批量覆写已有成员权限，不产生运行时动态继承” |

### 1.4 画布可见性、侦测模式与指定玩家视角估算

| 约束 | 13.351 源码依据 | 实现规则 |
| --- | --- | --- |
| Token 可见性判定链 | `Token#isVisible`（`client/canvas/placeables/token.mjs`）：`document.hidden && !isGM` → `false`；`!canvas.visibility.tokenVision` → `true`；`this.controlled` 或 `this.vision?.active` → `true`；否则 `canvas.visibility.testVisibility(this.center, {tolerance: Math.min(w, h) / 4, object: this})` | 按完全一致的短路顺序生成决定性依据链；首次命中即标为决定因素，其余条件保留为补充上下文 |
| `testVisibility` 四阶段测试 | `CanvasVisibility#testVisibility`（`client/canvas/groups/visibility.mjs`）：无激活 `visionSources` 时仅 `isGM` 可见；有视觉源时依次测试：1) `lightSource.data.vision` 光源；2) 非致盲视觉源的 `basicSight` 与 `lightPerception`；3) 目标为 `Token` 时其余 `detectionModes` | 逐条列出参与测试的光源、视觉源及各 `DetectionMode` 的 `_canDetect`（`BLIND`/`INVISIBLE`/`BURROW`/`FLY`/`HOVER`）、`_testRange` 与 `_testLOS` 结果 |
| 玩家控制状态决定视觉源集合 | `Token#_isVisionSource()`（`client/canvas/placeables/token.mjs`）：非 GM 若当前选中（controlled）了有视野且未隐藏的 Token，则仅用被控 Token 视野；否则回退为拥有 `OBSERVER` 权限的全部非隐藏有视野 Token | 当前客户端自身视角可直接读 `canvas.effects.visionSources`；GM 模拟其他玩家时，无法读取该玩家自己客户端的当前选中集合，默认按“未聚焦单选、合并其拥有 `OBSERVER` 权限的非隐藏视野棋子”估算，并在结果中显式标明 `fidelity: "estimated"` 与估算假设 |
| 其他画布对象可见性各有独立逻辑 | `Tile#isVisible`（`!hidden \|\| isGM`）、`Drawing#isVisible` / `MeasuredTemplate#isVisible`（`!hidden \|\| isAuthor \|\| isGM`）、`Note#isVisible`（关联 `page`/`entry` 的 `LIMITED` + 非 `global` 时 `testVisibility`）、`DoorControl#isVisible`（非 `SECRET` 门 + 两侧垂线点 `testVisibility`）、`Region#isVisible`（`visibility` 枚举与当前图层） | 按目标文档/Placeable 类型分派对应的核心规则，不把 Token 视野公式硬套到图块、绘图或区域上 |

### 1.5 信息保密门禁与视图宿主

| 约束 | 13.351 源码依据 | 实现规则 |
| --- | --- | --- |
| 非 GM 客户端同样持有本地对象引用 | `DocumentSheetV2` 默认 `viewPermission: LIMITED`（`client/applications/api/document-sheet.mjs`），`Token#_canView` 只需 `LIMITED`，而 `Token#observer` 与 `CombatTracker` 查看详情要求 `OBSERVER`；`ChatMessage#isContentVisible` 控制暗骰/盲骰内容 | 门禁必须在任何数据抽取之前执行：`effects`/`actorField` 完整明细要求 `OBSERVER`（`LIMITED` 仅返回受限提示，不泄露效果与字段）；`roll` 要求 `message.visible && message.isContentVisible`；`visibility` 非 GM 只能查自身视角，且拒绝泄露 `hidden`、`isSecret` 或无权限文档的存在与属性 |
| V13 上下文菜单钩子按文档名分发 | `DocumentDirectory#_onFirstRender`（`client/applications/sidebar/document-directory.mjs`）注册 `hookName: "get" + this.documentName + "ContextOptions"` 且 `parentClassHooks: false`；`ChatLog` 触发 `getChatMessageContextOptions`；`ApplicationV2#_headerControlButtons` 触发 `getHeaderControls<AppClass>` | 分别监听具体文档目录钩子（`getActorContextOptions` 等）、`getChatMessageContextOptions` 与表单标题控制钩子；不在其他模组元素内直接篡改 DOM |
| `ApplicationV2` 点击委托 | `ApplicationV2` 在根元素捕获 `[data-action]`（`client/applications/api/application.mjs`） | 内部交互统一使用 `data-rule-lens-*` 属性与纯 DOM 事件绑定，或受控 `actions`，不依赖 Handlebars |

## 2. 目录结构

```
projects/rule-lens/
  AGENTS.md  DESIGN.md  README.md  package.json  tsconfig.json
  docs/implementation.md
  types/api.d.ts        公开 API、Target Ref 与快照外框类型声明
  module/
    module.json  README.md
    scripts/
      constants.mjs   模块 id、ACTIVE_EFFECT_MODES 与权限常量标签、Target Ref 类型与快照版本
      access.mjs      纯逻辑：统一保密门禁与查看视角权限校验
      effects.mjs     纯逻辑：ActiveEffect 修改溯源、排序、覆写遮蔽与 4 类核心异常检查
      rolls.mjs       纯逻辑：Roll#terms 递归词法树拆解、每颗骰子状态与消息标记抽取
      visibility.mjs  纯逻辑 + 只读场景查询：文档 Ownership 溯源与画布可见性判定/估算链
      explain.mjs     Target Ref 归一化、调度入口与统一快照外框构造
      panel.mjs       RuleLensApp（ApplicationV2 自建 DOM、无 Handlebars、导出与跳转）
      main.mjs        设置、菜单、快捷键、原生上下文/HUD/标题钩子、sidebar-layout 接入与 api 暴露
    styles/rule-lens.css
    lang/en.json  lang/cn.json
  tests/              access、effects、rolls、visibility、explain 纯逻辑与 panel 的 jsdom 夹具测试
  tools/              本地化与语法检查、打包
```

`module.json`：id `rule-lens`，标题 `Rule Lens · 规则透镜`，版本 `0.1.0`，兼容 `minimum 13 / verified 13.351 / maximum 13`，**`relationships.requires` 为空**（不声明任何硬依赖），语言映射沿用工作区惯例（`en`，以及 `cn`、`zh`、`zh-CN`、`zh-Hans` 指向 `lang/cn.json`）。本地化键前缀为 `RULELENS.`。

## 3. 领域术语

| 术语 | 含义 |
| --- | --- |
| 目标引用（target ref） | 描述待解释对象的纯数据描述符，只使用 Foundry 原生标识（`uuid`、`messageId`、`path`、`userId`） |
| 权限门禁（access gate） | 先于数据采集运行的只读校验，决定允许完整解释、受限摘要或拒绝访问 |
| 修改溯源（effect provenance） | 目标文档上围绕某个或全部属性键的 `_source` 基线、有序变更条目、`overrides` 落值与状态链 |
| 核心异常（effect anomaly） | 基于 Foundry 核心字段识别的 `orphanedOrigin`、`dormant`、`expired`、`overrideConflict` 四类线索 |
| 掷骰节点（roll node） | 对 `Roll` 或 `RollTerm` 递归归一化后的纯数据节点，保留公式片段、骰面结果列表与修饰标签 |
| 有效权限（effective ownership） | 按 GM/封禁/合集/个人/默认/父级继承顺序算出的最终权限等级及命中层 |
| 视角模式（perspective mode） | 可见性解释的视角来源：`self`（当前客户端实时结果）或 `user`（GM 模拟指定玩家或全体对比） |
| 估算置信度（estimation fidelity） | `exact`（当前客户端实时几何判定）或 `estimated`（基于场景权限与视野参数的核心模拟估算） |
| 解释结果（explanation） | `explain(target)` 返回的稳定纯数据载荷，供 `RuleLensApp` 与外部调用方消费 |
| 快照外框（snapshot envelope） | 可选导出 JSON 时统一封装的标准头结构（`schemaVersion: 1`） |

## 4. 核心数据模型与纯逻辑

### 4.1 权限门禁（`access.mjs`）

所有解释请求先经过 `checkAccess(target, viewer)`，禁止先采集再隐藏：

- **Target `effects` / `actorField`**：
  - `viewer.isGM` 为真：允许完整溯源与异常检查。
  - 目标文档支持 `testUserPermission(viewer, "OBSERVER")` 且返回真：允许完整溯源。
  - 仅满足 `LIMITED` 但不足 `OBSERVER`：返回 `{ allowed: false, level: "limited", reason: "requiresObserver" }`，不返回 `changes`、`_source` 或效果清单。
  - 不足 `LIMITED`：返回 `{ allowed: false, level: "none", reason: "restricted" }`，不泄露文档名称与字段。
- **Target `roll`**：
  - 消息不存在或 `!message.visible`：返回 `{ allowed: false, reason: "restricted" }`。
  - `!message.isContentVisible`（如他人私密掷骰或未公开的盲骰）：返回 `{ allowed: false, reason: "concealed" }`，仅可显示作者与可见性受限说明，绝不读取 `message.rolls`、`terms` 或 `flags` 载荷细节。
- **Target `visibility`**：
  - 查询自身视角（缺省 `userId` 或 `userId === viewer.id`）：
    - 若目标为 `TokenDocument` / `Token`，且 `!viewer.isGM && (tokenDoc.hidden || tokenDoc.isSecret)`：直接返回 `{ allowed: false, reason: "restricted" }`，防止玩家借接口探测隐藏或秘密棋子。
    - 若目标为 `Actor` / `Item` / `JournalEntry` 等文档，不足 `LIMITED` 时同样返回 `{ allowed: false, reason: "restricted" }`。
  - 指定他人 `userId !== viewer.id` 或全员对比模式：仅 `viewer.isGM` 允许；非 GM 一律返回 `{ allowed: false, reason: "gmOnly" }`。

### 4.2 ActiveEffect 修改溯源与异常模型（`effects.mjs`）

输入支持 `Actor`（含合成 Token Actor）以及任何挂载 `effects` 集合的文档（如 `Item`），返回：

```js
{
  kind: "effects",
  uuid,
  documentName,
  name,
  focusPath: path ?? null,
  keys: [
    {
      key: "system.attributes.ac.bonus",
      sourceValue,            // foundry.utils.getProperty(doc._source, key)
      finalValue,             // foundry.utils.getProperty(doc, key)
      overrideValue,          // foundry.utils.getProperty(doc.overrides, key)
      hasOverride,
      entries: [
        {
          effectId, effectUuid, effectName,
          parentUuid, parentName, isTransferred,
          originUuid, originName, originStatus, // "resolved" | "none" | "compendiumPending" | "orphaned"
          canonicalIdentity,  // 若 Truesight 可用且命中的只读补充信息，否则 null
          mode, modeLabel,    // ADD / MULTIPLY / OVERRIDE / UPGRADE / DOWNGRADE / CUSTOM
          value, priority, orderIndex,
          status,             // "applied" | "disabled" | "suppressed" | "overridden" | "customRuntime"
          statusReason
        }
      ]
    }
  ],
  anomalies: [
    { type, severity, effectId, effectUuid, effectName, key?, detail }
  ]
}
```

关键纯规则：

1. **排序与 `overridden` 标记**：仅对 `effect.active`（`!disabled && !isSuppressed`）且非 `CUSTOM` 的有效变更计算顺序；当同键后续存在优先级更高（或同优先级靠后）的 `OVERRIDE`（mode `5`）并成功产值时，之前对该键的变更标记为 `overridden`，并记录覆盖者 `effectId`。
2. **四类核心异常**：
   - `orphanedOrigin`：`effect.origin` 非空，经同步及异步 UUID 解析均找不到对应文档。
   - `dormant`：`effect.disabled === true` 或 `effect.isSuppressed === true`。
   - `expired`：`effect.duration?.type !== "none"` 且数字 `remaining <= 0`。
   - `overrideConflict`：同 `key` 下存在两条及以上 `effect.active` 的 `OVERRIDE` 变更（或同一高优先级组竞争）。

### 4.3 Roll 构成拆解模型（`rolls.mjs`）

给定通过门禁的 `ChatMessage` 及 `rollIndex`（默认 `0`），对 `roll.terms` 递归构建树节点：

```js
{
  kind: "roll",
  messageId,
  rollIndex,
  rollCount,
  formula,                    // roll.formula
  total,                      // roll.total
  isDeterministic,
  rollOptions,                // 浅层可序列化 roll.options 键值
  flagScopes,                 // Object.keys(message.flags ?? {})
  nodes: [
    // kind: "dice" | "pool" | "parenthetical" | "function" | "numeric" | "operator" | "string"
    {
      kind: "dice",
      expression, formula, flavor, total,
      denomination, number, faces,
      modifiers,              // e.g. ["kh", "r1"]
      method,                 // 骰子履行方式标识（如 "digital" / "manual"）
      results: [
        {
          index, value, label,
          active, discarded, rerolled, exploded,
          success, failure, count
        }
      ],
      subRolls: []            // 当 _number 或 _faces 本身为 Roll 时附带子拆解
    }
  ]
}
```

对于 `PoolTerm` 保留 `results`（池级别保留/弃用计数）与各分支 `rolls`；对于 `ParentheticalTerm` 保留 `roll` 子树；对于 `FunctionTerm` 保留 `fn`、各参数 `rolls` 与计算后 `result`。不预设任何系统专用选项键，所有 `roll.options` 与 `term.options.flavor` 原样归档展示。

### 4.4 文档权限与画布可见性模型（`visibility.mjs`）

支持两层解释（当目标为 `TokenDocument` 或可放上画布的 `PlaceableObject` 文档时同时输出两层；当目标为世界/合集非画布文档时只输出权限层）：

1. **权限溯源（`ownership`）**：
   - 针对单个目标玩家或全部 `game.users` 列表，返回每名用户的 `{ userId, userName, role, effectiveLevel, levelLabel, source, factors }`。
   - `source` 精确枚举：`gmBypass`、`banned`、`compendiumRole`、`userExplicit`、`docDefault`、`parentInherit`（附递归父文档 `uuid` 与名称）、`none`。
   - 若文档所属 `folder` 非空，附带说明标记 `folderNote: "staticBatchOnly"`（解释文件夹权限配置只作用于配置当下的批量更新，不会动态继承）。
2. **画布可见性（`canvas`）**：
   - 仅在 `canvas.ready && targetScene === canvas.scene` 时执行实时或估算测试；若目标位于非当前激活场景，仅能基于 `hidden`、`tokenVision` 与静态配置说明规则前提并标为 `sceneNotViewed`。
   - 针对每个被检查用户输出 `{ userId, visible, fidelity, decisiveFactor, steps, observerTokens }`：
     - `decisiveFactor` 记录短路命中项（如 `hiddenFromNonGM`、`tokenVisionDisabled`、`controlledOrOwnVision`、`noActiveVisionSources`、`lightSourceVision`、`basicSight`、`lightPerception`、`detectionMode:<id>`、`blockedOrOutOfRange`）。
     - `steps` 逐条列出检测项（隐藏标记、棋子视野开关、目标状态效果如 `INVISIBLE`/`BURROW`/`FLY`/`HOVER`、各候选观察棋子的盲视状态/光照区间/视距/墙体阻挡与每条 `detectionModes` 的评估结论）。
   - **指定玩家估算实现约束**：当 GM 检查非当前用户时，若无法复用当前客户端 `canvas.effects.visionSources`，则枚举该玩家具备 `OBSERVER` 权限的非隐藏有视野 Token，复用 `CONFIG.Canvas.polygonBackends.sight`（`testCollision`）与 `CONFIG.Canvas.detectionModes` 的 `_canDetect` / `_testRange` / 角度判断逻辑做只读几何估算，并固定标注 `fidelity: "estimated"` 与“未同步该玩家客户端当前单独选中状态”提示。

### 4.5 统一 Target Ref 归一化与快照外框（`explain.mjs`）

`normalizeTarget(raw)` 把外部传入目标统一为内部规范结构：

| 输入形式 | 归一化结果 | 说明 |
| --- | --- | --- |
| `{ type: "effects", uuid, path? }` | `{ type: "effects", uuid, path: path ?? null }` | 标准效果溯源引用 |
| `{ type: "actorField", uuid, path }` | `{ type: "effects", uuid, path: path ?? null }` | 四模组公共 Target Ref 兼容映射 |
| `{ type: "roll", messageId, rollIndex? }` | `{ type: "roll", messageId, rollIndex: rollIndex ?? 0 }` | 聊天掷骰构成拆解引用 |
| `{ type: "visibility", uuid, userId? }` | `{ type: "visibility", uuid, userId: userId ?? null }` | 权限与画布可见性引用 |

面板内提供可选“导出当前解释快照（JSON）”操作，通过 `buildSnapshot(explanation, env)` 生成与四模组一致的外框（仅包含当前权限门禁允许公开的结果，绝不导出受限对象明文）：

```js
{
  schemaVersion: 1,
  producer: "rule-lens",
  moduleVersion,
  exportedAt,
  foundryVersion,
  systemId,
  worldId,
  userRole,
  data: explanation
}
```

## 5. 视图与触发入口

### 5.1 解释面板（`panel.mjs`）

`RuleLensApp` 继承 `foundry.applications.api.ApplicationV2`，自行实现 `_renderHTML` 与 `_replaceHTML` 构建原生 DOM，不使用 Handlebars 模板，便于 `jsdom` 测试：

- 窗口 id `rule-lens-panel`，默认单例，支持拖拽与调整尺寸。
- 顶部显示当前目标摘要、三大视角标签页（`effects` / `roll` / `visibility`）、“同步选中对象”开关与“导出快照”按钮。
- **效果溯源页**：按属性键分组展开表格，可筛选“全部变更 / 仅异常 / 指定属性路径”，顶部集中列出四类异常摘要标签并支持滚动定位与来源跳转。
- **掷骰拆解页**：树状缩进展示词法节点，逐颗渲染骰面徽章（区分保留、弃骰、重掷、爆骰与成功/失败），下方列出 `roll.options` 与消息 `flags` 命名空间标签。
- **权限与可见性页**：GM 显示玩家视角选择器（单人 / 对比全体玩家），玩家只显示自身视角；上方展示文档有效权限表格，下方展示画布可见性判定链、决定性因素与估算置信度标记。
- 所有内部按钮使用 `data-rule-lens-action` 等模组私有属性委托处理，不混入 `ApplicationV2` 的 `data-action`；`updateActor`、`create/update/deleteActiveEffect`、`updateChatMessage`、`updateToken`、`sightRefresh` 仅在面板处于打开且关联当前展示目标时以帧级去抖刷新。

### 5.2 触发入口（`main.mjs`）

全部通过 Foundry 原生钩子与官方注册 API 挂载，不替换原生组件：

| 入口 | 原生钩子 / API | 触发结果与门禁 |
| --- | --- | --- |
| 聊天卡片右键 | `Hooks.on("getChatMessageContextOptions", ...)` | 仅对 `message.isRoll && message.isContentVisible` 显示“拆解掷骰构成”，调用 `open({ type: "roll", messageId })` |
| 目录条目右键 | `Hooks.on("getActorContextOptions", ...)` 等 `get<DocumentName>ContextOptions` | 对拥有 `OBSERVER` 的 Actor/Item 提供“溯源主动效果”，对有权限查看的文档（或 GM）提供“解释权限与可见性” |
| 表单标题栏控件 | `Hooks.on("getHeaderControlsActorSheetV2", ...)` / `getHeaderControlsDocumentSheetV2` | 在文档表单标题菜单增加只读入口，遵守文档 `testUserPermission` |
| 棋子悬浮控件 / 场景工具 | `Hooks.on("renderTokenHUD", ...)` 与 `getSceneControlButtons` | 在 `tokens` 工具组或当前选中 Token 上提供快速解释入口；非 GM 对隐藏或秘密目标不可见 |
| 快捷键与设置菜单 | `game.keybindings.register("rule-lens", "open", ...)` 与 `game.settings.registerMenu` | 默认不绑定冲突热键，唤出面板并自动载入当前受控 Token 或上次目标 |
| 侧栏快捷动作 | `ready` 时检测 `sidebar-layout` | 若 `sidebar-layout` 激活且存在 `api.registerAction`，注册 `rule-lens.open` |

## 6. 公开 API 与低耦合协作

`game.modules.get("rule-lens").api` 在 `ready` 时暴露以下最小只读接口：

| 成员 | 参数与返回值 | 用途 |
| --- | --- | --- |
| `open(target?)` | `target` 为 `effects`（兼容 `actorField`）、`roll` 或 `visibility` 引用；缺省时尝试读取当前受控 Token 的对应目标或打开空引导态 | 打开或聚焦 `RuleLensApp` 并展示对应解释 |
| `explain(target)` | 同上；同步/异步兼容，返回经过保密门禁后的纯数据 `explanation`（不支持或无权限时返回结构化拒绝对象，不抛未捕获异常） | 供其他模组、脚本或测试直接查询纯解释模型 |

与其他模组的运行时低耦合协作只在操作时检测 `const peer = game.modules.get(id); if (peer?.active && peer.api)`，全部在 `module.json` 保持零 `requires`：

| 协作模组 | 检测条件 | 跳转与联动方式 | 缺席时回退 |
| --- | --- | --- | --- |
| `chat-lens` | `api.focusMessage` / `api.openDetails` 存在 | 掷骰拆解页提供“定位原消息”与“查看消息详情”按钮 | 隐去这两个跳转按钮，原消息信息仍在本面板摘要展示 |
| `event-trace` | `api.open` 存在 | 效果溯源页提供“追踪文档变更”（`{ uuid }`）；掷骰拆解页提供“追踪消息事件”（`{ messageId }`） | 静默隐藏“追踪事件”按钮 |
| `runtime-monitor` | `api.open` 存在 | 掷骰拆解页列出的 `flagScopes` 模组名可跳转 `api.open({ moduleId })`；`CUSTOM` 效果旁可跳转 `api.open({ hookName: "applyActiveEffect" })` 查看挂载模组 | 显示为普通不可跳转文本标签 |
| `truesight` | `api.catalog` 存在且状态就绪 | 效果的 `origin` 指向物品或合集条目时，只读查询 `catalog.getMember(originUuid)` 补充规范条目身份与名称线索 | 直接显示 Foundry 原生文档 `name` |
| `sidebar-layout` | `api.registerAction` 存在 | `ready` 时注册 `id: "rule-lens.open"` 的动作入口 | 通过快捷键、设置菜单与右键/标题栏入口打开 |

## 7. 测试要求

使用 `node --test` 与 `jsdom`，保持核心逻辑测试与 DOM 夹具测试分离：

| 测试文件 | 覆盖场景 |
| --- | --- |
| `access.test.mjs` | 非 GM 对 `NONE` / `LIMITED` / `OBSERVER` 角色效果的门禁；他人私密/盲骰拦截；非 GM 禁止指定他人视角、禁止读取 `hidden` 或 `isSecret` Token；GM 对比全体玩家放行 |
| `effects.test.mjs` | `actor.effects` 与 `item.effects`（`transfer`）合并；显式 `priority` 与缺省 `mode * 10` 排序；高优先级 `OVERRIDE` 将前置变更标为 `overridden`；`disabled` 与 `isSuppressed` 区分；`CUSTOM` 标为运行时接管；`orphanedOrigin`（含合集同步/异步区分）、`dormant`、`expired` 与 `overrideConflict` 识别 |
| `rolls.test.mjs` | 扁平 `Die`（保留/弃骰/重掷/爆骰/成功计数）、`Coin`、`FateDie`、`NumericTerm`、`OperatorTerm`；嵌套 `ParentheticalTerm`、`PoolTerm`、`FunctionTerm` 与动态骰数子 `Roll`；`flavor`、`roll.options` 与 `message.flags` 命名空间抽取 |
| `visibility.test.mjs` | Ownership 顺序（GM、封禁、合集角色、个人、默认、嵌入式父级继承）及文件夹非动态继承提示；Token `hidden`、`tokenVision` 关闭、控制视野优先、光照/盲视/`DetectionMode`（`basicSight`/`lightPerception`/`seeInvisibility`/`feelTremor` 等）命中链路；实时 `exact` 与跨玩家 `estimated` 标记；`Tile`/`Drawing`/`Note`/`DoorControl`/`Region` 各自判定分支 |
| `explain.test.mjs` | `actorField` 向 `effects` 映射；无效 target ref 归一化；门禁拒绝返回受限结构；`buildSnapshot` 生成标准 `schemaVersion: 1` 外框且不含受限明文 |
| `panel.test.mjs` | 面板标签页切换、属性键与异常筛选、视角切换、对端模组在场/缺席时按钮显隐、快照导出触发、私有属性委托点击与键盘操作、`jsdom` 下渲染幂等性 |

本地检查脚本：`npm run check`（`tools/check-lang.mjs` 校验 `en.json` 与 `cn.json` 键集一致且脚本引用的全部本地化键存在，对所有 `.mjs` 执行 `node --check`，并运行 `tsc --noEmit` 类型检查）。

隔离实机验证：使用工作区启动脚本加载隔离世界副本分别测试 GM 与玩家客户端，核对：

- 真实角色卡 `ActiveEffect` 溯源与异常定位（含合集物品转移效果）。
- 公开掷骰、私密掷骰与盲骰在 GM 与玩家客户端的拆解及拦截表现。
- Token 隐身、黑暗与光照、墙体视线遮挡、侦测模式过滤在实时视角与 GM 模拟玩家视角下的对比核验。
- 与 `chat-lens`、`event-trace`、`runtime-monitor`、`sidebar-layout` 联合启用及单独启用时的互跳、右键菜单共存与静默降级。

## 8. 当前边界

- **系统无关与不仿真自定义逻辑**：不内置任何游戏系统（如 dnd5e）的衍生公式引擎；对于 `CUSTOM`（mode 0）主动效果及系统自身 `prepareDerivedData` 的复杂运算，Rule Lens 只展示源值、变更记录、覆写落值与终值，不尝试预测或重算系统私有公式。
- **Roll 归因限于 Foundry 核心与显式标记**：`Roll` 本身不携带物品或能力来源引用，拆解器只呈现核心词法树、`flavor`、`options` 与消息 `flags` 命名空间，不硬编码第三方或系统的私有 `flags` 载荷结构。
- **跨玩家画布可见性属于核心估算**：由于 Foundry 客户端只为当前登录用户维护实时 `visionSources` 渲染多边形且不会广播他端当前选中棋子列表，GM 模拟另一位玩家时按“该玩家全部有 `OBSERVER` 权限的非隐藏视觉棋子”进行只读几何估算，并明确标注 `estimated`。
- **不持久化与仅限 V13**：所有解释结果在查询时实时计算，不向世界设置或文档写入历史；源码语义锚定 Foundry VTT V13（13.351）。
