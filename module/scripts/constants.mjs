// @ts-check

/**
 * Shared constants, Foundry mode/level enums, and domain label keys for Rule Lens.
 */

export const MODULE_ID = "rule-lens";
export const LOCALE_PREFIX = "RULELENS.";
export const SCHEMA_VERSION = 1;

export const ACTIVE_EFFECT_MODES = Object.freeze({
  CUSTOM: 0,
  MULTIPLY: 1,
  ADD: 2,
  DOWNGRADE: 3,
  UPGRADE: 4,
  OVERRIDE: 5
});

/** @type {Readonly<Record<number, string>>} */
export const ACTIVE_EFFECT_MODE_LABELS = Object.freeze({
  0: "CUSTOM",
  1: "MULTIPLY",
  2: "ADD",
  3: "DOWNGRADE",
  4: "UPGRADE",
  5: "OVERRIDE"
});

export const OWNERSHIP_LEVELS = Object.freeze({
  INHERIT: -1,
  NONE: 0,
  LIMITED: 1,
  OBSERVER: 2,
  OWNER: 3
});

/** @type {Readonly<Record<number, string>>} */
/** @type {Readonly<Record<number, string>>} */
export const OWNERSHIP_LEVEL_LABELS = Object.freeze({
  [-1]: "INHERIT",
  0: "NONE",
  1: "LIMITED",
  2: "OBSERVER",
  3: "OWNER"
});

/** @type {Readonly<Record<string, number>>} */
export const USER_ROLES = Object.freeze({
  NONE: 0,
  PLAYER: 1,
  TRUSTED: 2,
  ASSISTANT: 3,
  GAMEMASTER: 4
});

/** @type {Readonly<Record<number, string>>} */
export const USER_ROLE_LABELS = Object.freeze({
  0: "NONE",
  1: "PLAYER",
  2: "TRUSTED",
  3: "ASSISTANT",
  4: "GAMEMASTER"
});

/** @type {readonly import('../../types/api.d.ts').EffectAnomalyKind[]} */
export const EFFECT_ANOMALY_KINDS = Object.freeze([
  "orphanedOrigin",
  "dormant",
  "expired",
  "overrideConflict"
]);

/** @type {readonly import('../../types/api.d.ts').EffectEntryStatus[]} */
export const EFFECT_ENTRY_STATUSES = Object.freeze([
  "applied",
  "disabled",
  "suppressed",
  "overridden",
  "customRuntime"
]);

/** @type {readonly import('../../types/api.d.ts').OwnershipSource[]} */
export const OWNERSHIP_SOURCES = Object.freeze([
  "gmBypass",
  "banned",
  "compendiumRole",
  "userExplicit",
  "docDefault",
  "parentInherit",
  "none"
]);

export const ROLL_NODE_KINDS = Object.freeze([
  "dice",
  "pool",
  "parenthetical",
  "function",
  "numeric",
  "operator",
  "string"
]);

export const ACCESS_REASONS = Object.freeze([
  "requiresObserver",
  "restricted",
  "concealed",
  "gmOnly",
  "invalidTarget"
]);

export const CANVAS_FACTOR_KEYS = Object.freeze([
  "hiddenFromNonGM",
  "tokenVisionDisabled",
  "controlledOrOwnVision",
  "noActiveVisionSources",
  "lightSourceVision",
  "basicSight",
  "lightPerception",
  "blockedOrOutOfRange",
  "notHidden",
  "gmBypass",
  "authorBypass",
  "lacksLimitedOwnership",
  "globalMapNote",
  "secretDoor",
  "regionAlwaysVisible",
  "regionGamemasterOnly",
  "regionLayerActive",
  "regionLayerInactive"
]);

/** @type {readonly ("effects" | "roll" | "visibility")[]} */
export const TABS = Object.freeze(["effects", "roll", "visibility"]);

export const ALL_USERS_SENTINEL = "*";

/**
 * Resolve a readable label for an ActiveEffect mode number.
 * @param {number} mode
 * @returns {string}
 */
export function getEffectModeLabel(mode) {
  return ACTIVE_EFFECT_MODE_LABELS[mode] ?? "CUSTOM";
}

/**
 * Resolve a readable label for a document ownership numeric level.
 * @param {number} level
 * @returns {string}
 */
export function getOwnershipLevelLabel(level) {
  return OWNERSHIP_LEVEL_LABELS[level] ?? "NONE";
}
