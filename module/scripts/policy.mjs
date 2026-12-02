// @ts-check

/**
 * Pure policy decisions for managing player interactions with the top-right
 * active effects panel (`dfreds-effects-panel`). Zero Foundry globals.
 */

import {
  DIRECT_DELETE_ACTIONS,
  EFFECTS_PANEL_BEHAVIOR,
  EFFECTS_PANEL_SETTING_KEYS,
  PENDING_CONTEXT_TTL_MS
} from "./constants.mjs";

/** @typedef {import('../../types/api.d.ts').DirectDeleteAction} DirectDeleteAction */
/** @typedef {import('../../types/api.d.ts').PanelInteractionDecision} PanelInteractionDecision */
/** @typedef {import('../../types/api.d.ts').PendingEffectsPanelContext} PendingEffectsPanelContext */

/**
 * Determine whether the current user is subject to player-only panel delete restrictions.
 * Both Gamemaster and Assistant GM (`user.isGM === true` in Foundry V13) are exempt.
 *
 * @param {{ isGM?: boolean } | null | undefined} user
 * @returns {boolean}
 */
export function isRestrictedUser(user) {
  return Boolean(user) && !user?.isGM;
}

/**
 * Determine whether the panel delete guard should enforce rules in this context.
 *
 * @param {{
 *   user: { isGM?: boolean } | null | undefined;
 *   enabled: boolean;
 *   effectsPanelActive: boolean;
 * }} state
 * @returns {boolean}
 */
export function shouldEnforcePolicy({ user, enabled, effectsPanelActive }) {
  return Boolean(enabled && effectsPanelActive && isRestrictedUser(user));
}

/**
 * Normalize direct-delete interception strategy to a supported enum value.
 *
 * @param {unknown} value
 * @returns {DirectDeleteAction}
 */
export function normalizeDirectDeleteAction(value) {
  if (typeof value === "string" && DIRECT_DELETE_ACTIONS.includes(/** @type {DirectDeleteAction} */ (value))) {
    return /** @type {DirectDeleteAction} */ (value);
  }
  return "disable";
}

/**
 * Map effect temporality and Shift modifier to the matching dfreds-effects-panel setting key.
 *
 * @param {{ isTemporary: boolean; isShift: boolean }} flags
 * @returns {string}
 */
export function resolveBehaviorSettingKey({ isTemporary, isShift }) {
  if (isTemporary && isShift) return EFFECTS_PANEL_SETTING_KEYS.TEMPORARY_SHIFT_RIGHT_CLICK;
  if (!isTemporary && isShift) return EFFECTS_PANEL_SETTING_KEYS.PASSIVE_SHIFT_RIGHT_CLICK;
  if (isTemporary) return EFFECTS_PANEL_SETTING_KEYS.TEMPORARY_RIGHT_CLICK;
  return EFFECTS_PANEL_SETTING_KEYS.PASSIVE_RIGHT_CLICK;
}

/**
 * Decide how a player's right-click on an effects-panel icon should be handled.
 *
 * @param {{
 *   userRole: number;
 *   allowRightClickRole: number;
 *   isItemEffect: boolean;
 *   allowRightClickingItemEffects: boolean;
 *   configuredBehavior: string;
 *   directDeleteAction: unknown;
 * }} input
 * @returns {PanelInteractionDecision}
 */
export function resolveRightClickDecision({
  userRole,
  allowRightClickRole,
  isItemEffect,
  allowRightClickingItemEffects,
  configuredBehavior,
  directDeleteAction
}) {
  if (userRole < allowRightClickRole) {
    return { kind: "passthrough", reason: "roleBelowThreshold" };
  }
  if (isItemEffect && !allowRightClickingItemEffects) {
    return { kind: "passthrough", reason: "itemEffectsDisallowed" };
  }
  if (configuredBehavior === EFFECTS_PANEL_BEHAVIOR.DIALOG) {
    return { kind: "guardDialog" };
  }
  if (configuredBehavior === EFFECTS_PANEL_BEHAVIOR.DELETE) {
    const action = normalizeDirectDeleteAction(directDeleteAction);
    if (action === "dialog") return { kind: "interceptOpenDialog" };
    if (action === "block") return { kind: "interceptBlockOnly" };
    return { kind: "interceptToggleDisable" };
  }
  return { kind: "passthrough", reason: "nonDeleteBehavior" };
}

/**
 * Check whether a captured right-click context is still fresh for dialog matching.
 *
 * @param {PendingEffectsPanelContext | null | undefined} pending
 * @param {number} [now]
 * @param {number} [ttlMs]
 * @returns {boolean}
 */
export function isFreshPendingContext(pending, now = Date.now(), ttlMs = PENDING_CONTEXT_TTL_MS) {
  if (!pending || typeof pending.openedAt !== "number" || !Number.isFinite(pending.openedAt)) {
    return false;
  }
  const age = now - pending.openedAt;
  return age >= 0 && age <= ttlMs;
}

/**
 * Choose a safe non-delete right-click behavior when hiding the "delete" option in SettingsConfig.
 *
 * @param {unknown} directDeleteAction
 * @returns {"dialog" | "disable"}
 */
export function resolveSettingsFallbackBehavior(directDeleteAction) {
  return normalizeDirectDeleteAction(directDeleteAction) === "dialog"
    ? EFFECTS_PANEL_BEHAVIOR.DIALOG
    : EFFECTS_PANEL_BEHAVIOR.DISABLE;
}
