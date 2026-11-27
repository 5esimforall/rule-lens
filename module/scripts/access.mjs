// @ts-check

/**
 * Pure access-control gate executed before any data extraction.
 * Enforces Foundry V13 document ownership, roll content visibility,
 * and hidden/secret token protection.
 */

import {ALL_USERS_SENTINEL, OWNERSHIP_LEVELS} from "./constants.mjs";

/** @typedef {import('../../types/api.d.ts').AccessDecision} AccessDecision */
/** @typedef {import('../../types/api.d.ts').RuleTargetRef} RuleTargetRef */

const SECRET_DISPOSITION = -2;
const SECRET_DOOR = 2;
const GM_REGION_VISIBILITY = 1;

/**
 * Resolve numeric ownership level threshold from string or numeric permission.
 * @param {string | number} permission
 * @returns {number}
 */
function toPermissionLevel(permission) {
  if (typeof permission === "number" && Number.isFinite(permission)) return permission;
  if (typeof permission === "string") {
    const key = /** @type {keyof typeof OWNERSHIP_LEVELS} */ (permission);
    if (Object.hasOwn(OWNERSHIP_LEVELS, key)) return OWNERSHIP_LEVELS[key];
  }
  return OWNERSHIP_LEVELS.OWNER;
}

/**
 * Test whether a viewer holds at least the requested permission on a document.
 * @param {any} doc
 * @param {any} viewer
 * @param {string | number} permission
 * @param {Set<any>} [visited]
 * @returns {boolean}
 */
export function hasPermission(doc, viewer, permission, visited = new Set()) {
  if (!doc || !viewer || visited.has(doc)) return false;
  visited.add(doc);
  if (viewer.isGM) return true;
  if (viewer.isBanned) return false;
  if (typeof doc.testUserPermission === "function") {
    return Boolean(doc.testUserPermission(viewer, permission));
  }
  const threshold = toPermissionLevel(permission);
  if (typeof doc.getUserLevel === "function") {
    return Number(doc.getUserLevel(viewer)) >= threshold;
  }
  if (doc.ownership && typeof doc.ownership === "object") {
    const hasExplicit = viewer.id != null && Object.hasOwn(doc.ownership, viewer.id);
    const raw = hasExplicit ? doc.ownership[viewer.id] : doc.ownership.default;
    const level = raw === undefined ? OWNERSHIP_LEVELS.NONE : Number(raw);
    if (level === OWNERSHIP_LEVELS.INHERIT) {
      return doc.parent ? hasPermission(doc.parent, viewer, threshold, visited) : false;
    }
    return level >= threshold;
  }
  if (doc.parent) {
    return hasPermission(doc.parent, viewer, threshold, visited);
  }
  return false;
}

/**
 * Determine whether a TokenDocument is hidden or secret for the given viewer.
 * @param {any} tokenDoc
 * @param {any} viewer
 * @returns {boolean}
 */
export function isTokenConcealed(tokenDoc, viewer) {
  if (!tokenDoc || viewer?.isGM) return false;
  if (tokenDoc.hidden) return true;
  if (tokenDoc.isSecret) return true;
  if (tokenDoc.disposition === SECRET_DISPOSITION && !hasPermission(tokenDoc, viewer, "OBSERVER")) {
    return true;
  }
  return false;
}

/**
 * Check whether a target object represents a TokenDocument / Token.
 * @param {any} doc
 * @returns {boolean}
 */
function isTokenDocumentLike(doc) {
  if (!doc) return false;
  return doc.documentName === "Token"
    || doc.constructor?.documentName === "Token"
    || ("hidden" in doc && ("disposition" in doc || "sight" in doc || "actorLink" in doc));
}

/**
 * Check access for effects / actorField targets.
 * Requires GM or OBSERVER permission; LIMITED yields requiresObserver.
 * @param {any} viewer
 * @param {any} resolved
 * @returns {AccessDecision}
 */
function checkEffectsAccess(viewer, resolved) {
  const tokenDoc = resolved?.tokenDoc ?? null;
  if (tokenDoc && isTokenConcealed(tokenDoc, viewer)) {
    return {allowed: false, level: "none", reason: "restricted"};
  }
  const doc = resolved?.doc ?? resolved?.actor ?? resolved?.document ?? null;
  if (!doc) {
    return {allowed: false, level: "none", reason: "restricted"};
  }
  if (viewer?.isGM) return {allowed: true};
  if (hasPermission(doc, viewer, "OBSERVER")) return {allowed: true};
  if (hasPermission(doc, viewer, "LIMITED")) {
    return {allowed: false, level: "limited", reason: "requiresObserver"};
  }
  return {allowed: false, level: "none", reason: "restricted"};
}

/**
 * Check access for roll targets.
 * Enforces message.visible and message.isContentVisible before reading rolls/flags.
 * @param {any} resolved
 * @returns {AccessDecision}
 */
function checkRollAccess(resolved) {
  const message = resolved?.message ?? resolved?.doc ?? null;
  if (!message || !message.visible) {
    return {allowed: false, reason: "restricted"};
  }
  if (!message.isContentVisible) {
    return {allowed: false, reason: "concealed"};
  }
  return {allowed: true};
}

/**
 * Check access for visibility targets.
 * Non-GM users cannot query other users or all-users perspectives,
 * cannot probe hidden/secret tokens, and cannot read documents below LIMITED.
 * @param {any} target
 * @param {any} viewer
 * @param {any} resolved
 * @returns {AccessDecision}
 */
function checkVisibilityAccess(target, viewer, resolved) {
  const requestedUserId = target?.userId ?? null;
  const isAllUsers = requestedUserId === ALL_USERS_SENTINEL || Boolean(target?.allUsers);
  const viewerId = viewer?.id ?? null;
  const isSelf = !isAllUsers && (requestedUserId === null || requestedUserId === viewerId);

  if (!isSelf) {
    if (!viewer?.isGM) return {allowed: false, reason: "gmOnly"};
  }

  const doc = resolved?.doc ?? resolved?.document ?? resolved?.tokenDoc ?? null;
  const tokenDoc = resolved?.tokenDoc ?? (isTokenDocumentLike(doc) ? doc : null);

  if (!doc && !tokenDoc) {
    return {allowed: false, level: "none", reason: "restricted"};
  }

  if (viewer?.isGM) return {allowed: true};

  if (tokenDoc) {
    if (isTokenConcealed(tokenDoc, viewer)) {
      return {allowed: false, level: "none", reason: "restricted"};
    }
    return {allowed: true};
  }

  const docName = doc.documentName ?? doc.constructor?.documentName ?? "";
  switch (docName) {
    case "Tile":
      return doc.hidden ? {allowed: false, level: "none", reason: "restricted"} : {allowed: true};
    case "Drawing":
    case "MeasuredTemplate": {
      const isAuthor = Boolean(doc.isAuthor)
        || (viewerId != null && (doc.author?.id === viewerId || doc.author === viewerId));
      return (doc.hidden && !isAuthor)
        ? {allowed: false, level: "none", reason: "restricted"}
        : {allowed: true};
    }
    case "Wall":
      return doc.door === SECRET_DOOR
        ? {allowed: false, level: "none", reason: "restricted"}
        : {allowed: true};
    case "Region":
      return doc.visibility === GM_REGION_VISIBILITY
        ? {allowed: false, level: "none", reason: "restricted"}
        : {allowed: true};
    case "Note": {
      const accessDoc = doc.page ?? doc.entry ?? doc;
      return hasPermission(accessDoc, viewer, "LIMITED")
        ? {allowed: true}
        : {allowed: false, level: "none", reason: "restricted"};
    }
    default:
      return hasPermission(doc, viewer, "LIMITED")
        ? {allowed: true}
        : {allowed: false, level: "none", reason: "restricted"};
  }
}

/**
 * Evaluate access permission for a target before extracting any sensitive fields.
 * @param {RuleTargetRef | { type?: string, userId?: string | null, allUsers?: boolean }} target
 * @param {any} viewer
 * @param {any} resolved
 * @returns {AccessDecision}
 */
export function checkAccess(target, viewer, resolved) {
  if (!target || typeof target !== "object") {
    return {allowed: false, level: "none", reason: "restricted"};
  }
  switch (target.type) {
    case "effects":
    case "actorField":
      return checkEffectsAccess(viewer, resolved);
    case "roll":
      return checkRollAccess(resolved);
    case "visibility":
      return checkVisibilityAccess(target, viewer, resolved);
    default:
      return {allowed: false, level: "none", reason: "restricted"};
  }
}
