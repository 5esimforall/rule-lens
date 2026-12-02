// @ts-check

/**
 * Foundry V13 entrypoint for Rule Lens.
 * Governs player right-click interactions on the top-right active effects panel
 * (`dfreds-effects-panel`) so players can enable/disable effects there without
 * deleting them directly; effect deletion remains available on character sheets.
 */

import {
  EFFECTS_PANEL_DIALOG_TITLE_KEY,
  EFFECTS_PANEL_ENABLE_LABEL_KEY,
  EFFECTS_PANEL_MODULE_ID,
  EFFECTS_PANEL_SELECTOR,
  EFFECTS_PANEL_SETTING_KEYS,
  EFFECT_ICON_SELECTOR,
  EFFECT_ITEM_SELECTOR,
  MODULE_ID,
  SETTINGS
} from "./constants.mjs";
import {
  buildDisableOnlyDialogContent,
  isEffectsPanelDialog,
  sanitizeEffectsPanelDialog,
  sanitizeEffectsPanelSettings
} from "./dom.mjs";
import {
  isRestrictedUser,
  normalizeDirectDeleteAction,
  resolveBehaviorSettingKey,
  resolveRightClickDecision,
  resolveSettingsFallbackBehavior,
  shouldEnforcePolicy
} from "./policy.mjs";

/** @typedef {import('../../types/api.d.ts').DirectDeleteAction} DirectDeleteAction */
/** @typedef {import('../../types/api.d.ts').PendingEffectsPanelContext} PendingEffectsPanelContext */
/** @typedef {import('../../types/api.d.ts').RuleLensApi} RuleLensApi */
/** @typedef {import('../../types/api.d.ts').RuleLensPolicyState} RuleLensPolicyState */

/**
 * Create an isolated controller for Rule Lens policy enforcement.
 * Accepts an optional runtime environment object for unit and jsdom testing.
 *
 * @param {any} [env]
 */
export function createRuleLensController(env = {}) {
  /** @type {PendingEffectsPanelContext | null} */
  let pendingContext = null;
  let captureListenerInstalled = false;

  const getGame = () => env.game ?? (typeof game !== "undefined" ? game : undefined);
  const getCanvas = () => env.canvas ?? (typeof canvas !== "undefined" ? canvas : undefined);
  const getUi = () => env.ui ?? (typeof ui !== "undefined" ? ui : undefined);
  const getDocument = () => env.document ?? (typeof document !== "undefined" ? document : undefined);
  const getDialogV2 = () => env.DialogV2 ?? (typeof foundry !== "undefined" ? foundry?.applications?.api?.DialogV2 : undefined);
  const getItemClass = () => env.ItemClass ?? (typeof Item !== "undefined" ? Item : undefined);
  const now = () => (typeof env.now === "function" ? env.now() : Date.now());

  /**
   * Localize a key safely using Foundry's i18n helper.
   *
   * @param {string} key
   * @returns {string}
   */
  function localize(key) {
    const i18n = getGame()?.i18n;
    if (typeof i18n?.localize === "function") {
      return i18n.localize(key);
    }
    return key;
  }

  /**
   * Format a localization key with substitution data safely.
   *
   * @param {string} key
   * @param {Record<string, string>} data
   * @returns {string}
   */
  function format(key, data) {
    const i18n = getGame()?.i18n;
    if (typeof i18n?.format === "function") {
      return i18n.format(key, data);
    }
    let text = localize(key);
    for (const [token, value] of Object.entries(data)) {
      text = text.replaceAll(`{${token}}`, value);
    }
    return text;
  }

  /**
   * Read whether player delete restriction is currently enabled.
   *
   * @returns {boolean}
   */
  function isPolicyEnabled() {
    const runtimeGame = getGame();
    try {
      if (runtimeGame?.settings?.settings?.has?.(`${MODULE_ID}.${SETTINGS.RESTRICT_PLAYER_PANEL_DELETE}`)) {
        return Boolean(runtimeGame.settings.get(MODULE_ID, SETTINGS.RESTRICT_PLAYER_PANEL_DELETE));
      }
    } catch {
      return true;
    }
    return true;
  }

  /**
   * Read configured fallback action when a player's right-click shortcut maps to direct delete.
   *
   * @returns {DirectDeleteAction}
   */
  function getDirectDeleteAction() {
    const runtimeGame = getGame();
    try {
      if (runtimeGame?.settings?.settings?.has?.(`${MODULE_ID}.${SETTINGS.DIRECT_DELETE_ACTION}`)) {
        return normalizeDirectDeleteAction(
          runtimeGame.settings.get(MODULE_ID, SETTINGS.DIRECT_DELETE_ACTION)
        );
      }
    } catch {
      return "disable";
    }
    return "disable";
  }

  /**
   * Check whether dfreds-effects-panel is active in the current world.
   *
   * @returns {boolean}
   */
  function isEffectsPanelActive() {
    return Boolean(getGame()?.modules?.get?.(EFFECTS_PANEL_MODULE_ID)?.active);
  }

  /**
   * Check whether the controller should actively enforce restrictions right now.
   *
   * @returns {boolean}
   */
  function isEnforcingNow() {
    return shouldEnforcePolicy({
      user: getGame()?.user,
      enabled: isPolicyEnabled(),
      effectsPanelActive: isEffectsPanelActive()
    });
  }

  /**
   * Read a dfreds-effects-panel setting safely with fallback if unregistered.
   *
   * @template T
   * @param {string} key
   * @param {T} fallback
   * @returns {T}
   */
  function readEffectsPanelSetting(key, fallback) {
    const runtimeGame = getGame();
    const fullKey = `${EFFECTS_PANEL_MODULE_ID}.${key}`;
    try {
      if (runtimeGame?.settings?.settings?.has && !runtimeGame.settings.settings.has(fullKey)) {
        return fallback;
      }
      const value = runtimeGame?.settings?.get?.(EFFECTS_PANEL_MODULE_ID, /** @type {any} */ (key));
      return value === undefined ? fallback : /** @type {T} */ (value);
    } catch {
      return fallback;
    }
  }

  /**
   * Resolve the target ActiveEffect displayed by dfreds-effects-panel using the same
   * actor precedence as dfreds-effects-panel (controlled token actor, else assigned character).
   *
   * @param {string} effectId
   * @returns {any}
   */
  function resolveTargetEffect(effectId) {
    if (!effectId) return null;
    const runtimeCanvas = getCanvas();
    const runtimeGame = getGame();
    const actor = runtimeCanvas?.tokens?.controlled?.[0]?.actor ?? runtimeGame?.user?.character ?? null;
    if (!actor || typeof actor.allApplicableEffects !== "function") return null;
    for (const effect of actor.allApplicableEffects() || []) {
      if (effect?.id === effectId || effect?._id === effectId) {
        return effect;
      }
    }
    return null;
  }

  /**
   * Toggle an effect's `disabled` flag without deleting it.
   *
   * @param {any} effect
   * @returns {Promise<void>}
   */
  async function toggleEffectDisabled(effect) {
    try {
      await effect.update({ disabled: !effect.disabled });
      getGame()?.modules?.get?.(EFFECTS_PANEL_MODULE_ID)?.effectsPanel?.refresh?.();
    } catch {
      // Leave Foundry's permission or document update errors unhandled by us when rejected.
    }
  }

  /**
   * Open Rule Lens's disable-only DialogV2 replacement for direct-delete shortcuts.
   *
   * @param {any} effect
   * @param {MouseEvent} event
   * @returns {Promise<void>}
   */
  async function openDisableOnlyDialog(effect, event) {
    const DialogV2 = getDialogV2();
    if (typeof DialogV2?.wait !== "function") return;
    const isDisabled = Boolean(effect.disabled);
    const effectName = String(effect.name ?? "");
    const title = localize(isDisabled ? "RULELENS.Dialog.EnableTitle" : "RULELENS.Dialog.DisableTitle");
    const promptText = format(
      isDisabled ? "RULELENS.Dialog.EnablePrompt" : "RULELENS.Dialog.DisablePrompt",
      { effect: effectName }
    );
    const hintText = localize("RULELENS.Dialog.DeleteOnSheetHint");
    const buttonLabel = localize(isDisabled ? "RULELENS.Dialog.EnableButton" : "RULELENS.Dialog.DisableButton");
    const buttonIcon = isDisabled ? "fa-solid fa-check" : "fa-solid fa-ban";
    const left = Math.max(8, (Number(event.clientX) || 0) - 300 - 18);
    const top = Math.max(8, Number(event.clientY) || 0);

    try {
      await DialogV2.wait({
        classes: ["rule-lens-managed-dialog"],
        window: { title, controls: [] },
        position: { width: 300, top, left },
        content: buildDisableOnlyDialogContent({ promptText, hintText }),
        buttons: [
          {
            action: "disable",
            label: buttonLabel,
            icon: buttonIcon,
            default: true,
            callback: async () => {
              await toggleEffectDisabled(effect);
            }
          }
        ]
      });
    } catch {
      // Dialog dismissal or runtime cancellation does not mutate documents.
    }
  }

  /**
   * Capture-phase document contextmenu listener for #effects-panel icons.
   * Runs ahead of dfreds-effects-panel's jQuery bubble listener on `.effect-icon-container`.
   *
   * @param {MouseEvent} event
   */
  function handleDocumentContextMenu(event) {
    if (!isEnforcingNow()) return;

    const target = /** @type {Element | null} */ (event?.target instanceof Object ? event.target : null);
    if (!target || typeof target.closest !== "function") return;

    const panelEl = target.closest(EFFECTS_PANEL_SELECTOR);
    if (!panelEl) return;

    const iconEl = target.closest(EFFECT_ICON_SELECTOR);
    if (!iconEl || !panelEl.contains(iconEl)) return;

    const itemEl = iconEl.closest(EFFECT_ITEM_SELECTOR);
    const effectId = itemEl?.getAttribute("data-effect-id") ?? "";
    const effect = resolveTargetEffect(effectId);
    if (!effect) return;

    const ItemClass = getItemClass();
    const isItemEffect = Boolean(
      effect.parent && (
        (typeof ItemClass === "function" && effect.parent instanceof ItemClass) ||
        effect.parent?.documentName === "Item"
      )
    );

    const runtimeGame = getGame();
    const userRole = Number(runtimeGame?.user?.role ?? 0);
    const allowRightClickRole = Number.parseInt(
      String(readEffectsPanelSetting(EFFECTS_PANEL_SETTING_KEYS.ALLOW_RIGHT_CLICK, "1")),
      10
    );
    const allowRightClickingItemEffects = Boolean(
      readEffectsPanelSetting(EFFECTS_PANEL_SETTING_KEYS.ALLOW_RIGHT_CLICKING_ITEM_EFFECTS, false)
    );
    const behaviorKey = resolveBehaviorSettingKey({
      isTemporary: Boolean(effect.isTemporary),
      isShift: Boolean(event.shiftKey)
    });
    const configuredBehavior = String(readEffectsPanelSetting(behaviorKey, "dialog"));

    const decision = resolveRightClickDecision({
      userRole,
      allowRightClickRole: Number.isFinite(allowRightClickRole) ? allowRightClickRole : 1,
      isItemEffect,
      allowRightClickingItemEffects,
      configuredBehavior,
      directDeleteAction: getDirectDeleteAction()
    });

    if (decision.kind === "passthrough") return;

    if (decision.kind === "guardDialog") {
      pendingContext = {
        effectId,
        effectName: String(effect.name ?? ""),
        disabled: Boolean(effect.disabled),
        openedAt: now()
      };
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    if (decision.kind === "interceptToggleDisable") {
      void toggleEffectDisabled(effect);
      getUi()?.notifications?.info?.(localize("RULELENS.Notice.DeleteRedirectedToDisable"));
      return;
    }

    if (decision.kind === "interceptOpenDialog") {
      void openDisableOnlyDialog(effect, event);
      return;
    }

    if (decision.kind === "interceptBlockOnly") {
      getUi()?.notifications?.warn?.(localize("RULELENS.Notice.DeleteBlockedOnPanel"));
    }
  }

  /**
   * Handle rendered DialogV2 windows to hide the delete button from dfreds-effects-panel dialogs.
   *
   * @param {any} app
   * @param {HTMLElement} element
   */
  function handleRenderDialogV2(app, element) {
    if (!isEnforcingNow()) return;

    const expectedTitle = localize(EFFECTS_PANEL_DIALOG_TITLE_KEY);
    if (!isEffectsPanelDialog(app, element, { pendingContext, expectedTitle, now: now() })) {
      return;
    }

    const matchedContext = pendingContext;
    pendingContext = null;

    const effectName = matchedContext?.effectName ?? "";
    sanitizeEffectsPanelDialog(app, element, {
      pendingContext: matchedContext,
      labels: {
        disableTitle: localize("RULELENS.Dialog.DisableTitle"),
        enableTitle: localize("RULELENS.Dialog.EnableTitle"),
        disablePrompt: format("RULELENS.Dialog.DisablePrompt", { effect: effectName }),
        enablePrompt: format("RULELENS.Dialog.EnablePrompt", { effect: effectName }),
        deleteHint: localize("RULELENS.Dialog.DeleteOnSheetHint"),
        enableLabel: localize(EFFECTS_PANEL_ENABLE_LABEL_KEY)
      }
    });
  }

  /**
   * Handle rendered SettingsConfig windows to hide "delete" in dfreds-effects-panel client selectors.
   *
   * @param {any} _app
   * @param {HTMLElement} element
   */
  function handleRenderSettingsConfig(_app, element) {
    if (!isEnforcingNow()) return;
    sanitizeEffectsPanelSettings(element, {
      fallbackBehavior: resolveSettingsFallbackBehavior(getDirectDeleteAction()),
      noticeText: localize("RULELENS.Settings.PanelDeleteRestrictedNote")
    });
  }

  /**
   * Register Rule Lens world settings during Foundry's init hook.
   */
  function registerSettings() {
    const runtimeGame = getGame();
    if (!runtimeGame?.settings?.register) return;

    runtimeGame.settings.register(MODULE_ID, SETTINGS.RESTRICT_PLAYER_PANEL_DELETE, {
      name: "RULELENS.Settings.RestrictPlayerPanelDelete.Name",
      hint: "RULELENS.Settings.RestrictPlayerPanelDelete.Hint",
      scope: "world",
      config: true,
      default: true,
      type: Boolean
    });

    runtimeGame.settings.register(MODULE_ID, SETTINGS.DIRECT_DELETE_ACTION, {
      name: "RULELENS.Settings.DirectDeleteAction.Name",
      hint: "RULELENS.Settings.DirectDeleteAction.Hint",
      scope: "world",
      config: true,
      default: "disable",
      type: String,
      choices: {
        disable: localize("RULELENS.Settings.DirectDeleteAction.Choices.disable"),
        dialog: localize("RULELENS.Settings.DirectDeleteAction.Choices.dialog"),
        block: localize("RULELENS.Settings.DirectDeleteAction.Choices.block")
      }
    });
  }

  /**
   * Attach the capture-phase contextmenu listener once on `document`.
   */
  function installCaptureListener() {
    const doc = getDocument();
    if (!doc || captureListenerInstalled || typeof doc.addEventListener !== "function") return;
    doc.addEventListener("contextmenu", handleDocumentContextMenu, { capture: true });
    captureListenerInstalled = true;
  }

  /**
   * Read a read-only policy state snapshot for inspection and testing.
   *
   * @returns {RuleLensPolicyState}
   */
  function getPolicyState() {
    const runtimeGame = getGame();
    return Object.freeze({
      active: Boolean(runtimeGame?.modules?.get?.(MODULE_ID)?.active),
      effectsPanelActive: isEffectsPanelActive(),
      restrictPlayerPanelDelete: isPolicyEnabled(),
      directDeleteAction: getDirectDeleteAction(),
      isRestrictedUser: isRestrictedUser(runtimeGame?.user)
    });
  }

  /**
   * Public read-only API exposed on `game.modules.get("rule-lens").api`.
   * @type {RuleLensApi}
   */
  const api = Object.freeze({
    getPolicyState
  });

  /**
   * Remove DOM listeners and clear transient matching context.
   */
  function dispose() {
    const doc = getDocument();
    if (doc && captureListenerInstalled && typeof doc.removeEventListener === "function") {
      doc.removeEventListener("contextmenu", handleDocumentContextMenu, { capture: true });
    }
    captureListenerInstalled = false;
    pendingContext = null;
  }

  return {
    api,
    dispose,
    getPolicyState,
    handleDocumentContextMenu,
    handleRenderDialogV2,
    handleRenderSettingsConfig,
    installCaptureListener,
    registerSettings
  };
}

/**
 * Register all Foundry V13 lifecycle hooks for Rule Lens.
 *
 * @param {any} [env]
 * @returns {ReturnType<typeof createRuleLensController>}
 */
export function registerRuleLensHooks(env = {}) {
  const controller = createRuleLensController(env);
  const runtimeHooks = env.Hooks ?? (typeof Hooks !== "undefined" ? Hooks : undefined);
  const getRuntimeGame = () => env.game ?? (typeof game !== "undefined" ? game : undefined);

  if (!runtimeHooks) return controller;

  runtimeHooks.once("init", () => {
    controller.registerSettings();
  });

  runtimeHooks.once("ready", () => {
    const mod = getRuntimeGame()?.modules?.get?.(MODULE_ID);
    if (mod) {
      mod.api = controller.api;
    }
    controller.installCaptureListener();
  });

  runtimeHooks.on("renderDialogV2", (/** @type {any} */ app, /** @type {HTMLElement} */ element) => {
    controller.handleRenderDialogV2(app, element);
  });

  runtimeHooks.on("renderSettingsConfig", (/** @type {any} */ app, /** @type {HTMLElement} */ element) => {
    controller.handleRenderSettingsConfig(app, element);
  });

  return controller;
}

if (typeof Hooks !== "undefined") {
  registerRuleLensHooks();
}
