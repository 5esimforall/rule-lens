// @ts-check

/**
 * Shared constants for Rule Lens player effects-panel delete guard.
 */

export const MODULE_ID = "rule-lens";
export const LOCALE_PREFIX = "RULELENS.";
export const EFFECTS_PANEL_MODULE_ID = "dfreds-effects-panel";

export const EFFECTS_PANEL_SELECTOR = "#effects-panel";
export const EFFECT_ICON_SELECTOR = ".effect-icon-container";
export const EFFECT_ITEM_SELECTOR = ".effect-item";

export const SETTINGS = Object.freeze({
  RESTRICT_PLAYER_PANEL_DELETE: "restrictPlayerPanelDelete",
  DIRECT_DELETE_ACTION: "directDeleteAction"
});

/** @type {readonly import('../../types/api.d.ts').DirectDeleteAction[]} */
export const DIRECT_DELETE_ACTIONS = Object.freeze(["disable", "dialog", "block"]);

export const EFFECTS_PANEL_BEHAVIOR = Object.freeze({
  DIALOG: "dialog",
  DELETE: "delete",
  DISABLE: "disable"
});

export const EFFECTS_PANEL_SETTING_KEYS = Object.freeze({
  ALLOW_RIGHT_CLICK: "allowRightClick",
  ALLOW_RIGHT_CLICKING_ITEM_EFFECTS: "allowRightClickingItemEffects",
  PASSIVE_RIGHT_CLICK: "passiveEffectsRightClickBehavior",
  TEMPORARY_RIGHT_CLICK: "temporaryEffectsRightClickBehavior",
  PASSIVE_SHIFT_RIGHT_CLICK: "passiveEffectsShiftRightClickBehavior",
  TEMPORARY_SHIFT_RIGHT_CLICK: "temporaryEffectsShiftRightClickBehavior"
});

export const EFFECTS_PANEL_BEHAVIOR_SETTING_KEYS = Object.freeze([
  EFFECTS_PANEL_SETTING_KEYS.PASSIVE_RIGHT_CLICK,
  EFFECTS_PANEL_SETTING_KEYS.TEMPORARY_RIGHT_CLICK,
  EFFECTS_PANEL_SETTING_KEYS.PASSIVE_SHIFT_RIGHT_CLICK,
  EFFECTS_PANEL_SETTING_KEYS.TEMPORARY_SHIFT_RIGHT_CLICK
]);

export const EFFECTS_PANEL_DIALOG_TITLE_KEY = "EffectsPanel.DeleteOrDisableEffect";
export const EFFECTS_PANEL_ENABLE_LABEL_KEY = "EffectsPanel.Enable";
export const PENDING_CONTEXT_TTL_MS = 1500;
