// @ts-check

/**
 * Target normalization, access-gated explanation orchestration,
 * and standardized snapshot envelope construction.
 */

import {checkAccess} from "./access.mjs";
import {ALL_USERS_SENTINEL, MODULE_ID, SCHEMA_VERSION, USER_ROLE_LABELS} from "./constants.mjs";
import {explainEffects} from "./effects.mjs";
import {explainRoll} from "./rolls.mjs";
import {explainCanvasVisibility, explainOwnership} from "./visibility.mjs";

/** @typedef {import('../../types/api.d.ts').DeniedExplanation} DeniedExplanation */
/** @typedef {import('../../types/api.d.ts').PerspectiveMode} PerspectiveMode */
/** @typedef {import('../../types/api.d.ts').RuleExplanation} RuleExplanation */
/** @typedef {import('../../types/api.d.ts').RuleLensSnapshotEnvelope} RuleLensSnapshotEnvelope */
/** @typedef {import('../../types/api.d.ts').RuleTargetRef} RuleTargetRef */

/**
 * Normalize an external target descriptor into canonical internal shape.
 * Maps `actorField` to `effects` and rejects invalid shapes with null.
 * @param {unknown} raw
 * @returns {Exclude<RuleTargetRef, { type: "actorField" }> | null}
 */
export function normalizeTarget(raw) {
  if (!raw || typeof raw !== "object") return null;
  const candidate = /** @type {Record<string, unknown>} */ (raw);
  const type = candidate.type;

  if (type === "effects" || type === "actorField") {
    if (typeof candidate.uuid !== "string" || !candidate.uuid.trim()) return null;
    const path = typeof candidate.path === "string" && candidate.path.trim()
      ? candidate.path.trim()
      : null;
    return {type: "effects", uuid: candidate.uuid.trim(), path};
  }

  if (type === "roll") {
    if (typeof candidate.messageId !== "string" || !candidate.messageId.trim()) return null;
    const rawIdx = candidate.rollIndex;
    const numIdx = rawIdx === undefined || rawIdx === null ? 0 : Number(rawIdx);
    const rollIndex = Number.isFinite(numIdx) && numIdx >= 0 ? Math.floor(numIdx) : 0;
    return {type: "roll", messageId: candidate.messageId.trim(), rollIndex};
  }

  if (type === "visibility") {
    if (typeof candidate.uuid !== "string" || !candidate.uuid.trim()) return null;
    const userId = typeof candidate.userId === "string" && candidate.userId.trim()
      ? candidate.userId.trim()
      : null;
    return {type: "visibility", uuid: candidate.uuid.trim(), userId};
  }

  return null;
}

/**
 * Resolve a Foundry document UUID via injected resolver or Foundry globals.
 * @param {string} uuid
 * @param {any} env
 * @returns {Promise<any>}
 */
async function resolveUuid(uuid, env) {
  if (!uuid) return null;
  if (typeof env?.resolveUuid === "function") {
    return env.resolveUuid(uuid);
  }
  const syncFn = env?.resolveUuidSync ?? globalThis.foundry?.utils?.fromUuidSync ?? globalThis.fromUuidSync;
  if (typeof syncFn === "function") {
    try {
      const syncDoc = syncFn(uuid, {strict: false});
      if (syncDoc) return syncDoc;
    } catch {
      // Fall through to async lookup.
    }
  }
  const asyncFn = globalThis.foundry?.utils?.fromUuid ?? globalThis.fromUuid;
  if (typeof asyncFn === "function") {
    return asyncFn(uuid);
  }
  return null;
}

/**
 * Resolve user collection array from env or game.users.
 * @param {any} env
 * @param {any} viewer
 * @returns {any[]}
 */
function resolveAllUsers(env, viewer) {
  const raw = env?.users ?? (typeof game !== "undefined" ? game.users : undefined) ?? [];
  const list = Array.from(raw?.values ? raw.values() : raw).filter(Boolean);
  if (list.length) return list;
  return viewer ? [viewer] : [];
}

/**
 * Resolve role label string for snapshot metadata.
 * @param {any} viewer
 * @returns {string}
 */
function resolveUserRoleLabel(viewer) {
  if (!viewer) return "NONE";
  if (typeof viewer.role === "number" && Object.hasOwn(USER_ROLE_LABELS, viewer.role)) {
    return USER_ROLE_LABELS[viewer.role];
  }
  return viewer.isGM ? "GAMEMASTER" : "PLAYER";
}

/**
 * Map an AccessDecision denial to a DeniedExplanation.
 * @param {Extract<import('../../types/api.d.ts').AccessDecision, { allowed: false }>} decision
 * @returns {DeniedExplanation}
 */
function toDeniedExplanation(decision) {
  /** @type {DeniedExplanation["access"]} */
  let access = "restricted";
  if (decision.level === "limited") access = "limited";
  else if (decision.reason === "concealed") access = "concealed";
  else if (decision.reason === "gmOnly") access = "gmOnly";
  return {
    kind: "denied",
    access,
    reason: decision.reason
  };
}

/**
 * Execute an access-gated explanation for any supported target reference.
 * Never throws on invalid, missing, or denied targets.
 * @param {RuleTargetRef | unknown} rawTarget
 * @param {any} [env]
 * @returns {Promise<RuleExplanation>}
 */
export async function explainTarget(rawTarget, env = {}) {
  try {
    const target = normalizeTarget(rawTarget);
    if (!target) {
      return {kind: "denied", access: "restricted", reason: "invalidTarget"};
    }

    const viewer = env?.viewer ?? (typeof game !== "undefined" ? game.user : undefined) ?? {id: "", isGM: false};

    if (target.type === "effects") {
      const resolvedObj = await resolveUuid(target.uuid, env);
      const isToken = resolvedObj?.documentName === "Token"
        || resolvedObj?.constructor?.documentName === "Token"
        || Boolean(resolvedObj?.document && resolvedObj?.actor);
      const tokenDoc = isToken ? (resolvedObj.document ?? resolvedObj) : null;
      const targetDoc = tokenDoc ? (tokenDoc.actor ?? resolvedObj.actor ?? null) : resolvedObj;

      const decision = checkAccess(target, viewer, {doc: targetDoc, tokenDoc});
      if (!decision.allowed) return toDeniedExplanation(decision);

      return await explainEffects(targetDoc, {
        path: target.path,
        legacyTransferral: env?.legacyTransferral,
        worldTime: env?.worldTime,
        resolveOriginSync: env?.resolveUuidSync,
        resolveOrigin: env?.resolveUuid,
        truesight: env?.truesight
      });
    }

    if (target.type === "roll") {
      const message = typeof env?.resolveMessage === "function"
        ? env.resolveMessage(target.messageId)
        : (typeof game !== "undefined" ? game.messages?.get?.(target.messageId) : undefined) ?? null;

      const decision = checkAccess(target, viewer, {message});
      if (!decision.allowed) return toDeniedExplanation(decision);

      return explainRoll(message, target.rollIndex, env);
    }

    // Visibility target
    const resolvedObj = await resolveUuid(target.uuid, env);
    const doc = resolvedObj?.document ?? resolvedObj ?? null;
    const placeable = resolvedObj?.document ? resolvedObj : (doc?.object ?? null);
    const isToken = doc?.documentName === "Token" || doc?.constructor?.documentName === "Token";
    const tokenDoc = isToken ? doc : null;

    const decision = checkAccess(target, viewer, {doc, tokenDoc, placeable});
    if (!decision.allowed) return toDeniedExplanation(decision);

    const allUsers = resolveAllUsers(env, viewer);
    const requestedId = target.userId ?? null;
    const isAllMode = requestedId === ALL_USERS_SENTINEL || requestedId === "all" && !allUsers.some(u => u.id === "all");

    /** @type {PerspectiveMode} */
    const perspective = (requestedId === null || requestedId === viewer?.id) && !isAllMode
      ? "self"
      : "user";

    let targetUsers;
    if (isAllMode) {
      targetUsers = allUsers;
    } else if (requestedId === null) {
      targetUsers = [viewer];
    } else {
      const matched = allUsers.find(u => u.id === requestedId);
      if (!matched) {
        return {kind: "denied", access: "restricted", reason: "unknownUser"};
      }
      targetUsers = [matched];
    }

    const ownership = explainOwnership(doc, targetUsers, env);
    const canvasVis = explainCanvasVisibility(placeable ?? doc, targetUsers, viewer, env);

    /** @type {import('../../types/api.d.ts').VisibilityExplanation} */
    const result = {
      kind: "visibility",
      uuid: String(doc?.uuid ?? target.uuid),
      documentName: String(doc?.documentName ?? doc?.constructor?.documentName ?? "Document"),
      name: String(doc?.name ?? doc?.id ?? target.uuid),
      perspective,
      ownership,
      canvas: canvasVis
    };
    if (doc?.folder) {
      result.folderNote = "staticBatchOnly";
    }
    return result;
  } catch {
    return {kind: "denied", access: "restricted", reason: "invalidTarget"};
  }
}

/**
 * Wrap an already access-gated RuleExplanation in the standardized snapshot envelope.
 * Never exposes fields stripped by access control.
 * @param {RuleExplanation} explanation
 * @param {any} [env]
 * @returns {RuleLensSnapshotEnvelope}
 */
export function buildSnapshot(explanation, env = {}) {
  const runtimeGame = typeof game !== "undefined" ? game : undefined;
  const viewer = env?.viewer ?? runtimeGame?.user;
  const mod = runtimeGame?.modules?.get?.(MODULE_ID);
  const safeData = /** @type {RuleExplanation} */ (JSON.parse(JSON.stringify(explanation)));
  return {
    schemaVersion: SCHEMA_VERSION,
    producer: MODULE_ID,
    moduleVersion: String(env?.moduleVersion ?? mod?.version ?? "0.1.0"),
    exportedAt: String(env?.exportedAt ?? new Date().toISOString()),
    foundryVersion: String(env?.foundryVersion ?? runtimeGame?.version ?? "13.351"),
    systemId: String(env?.systemId ?? runtimeGame?.system?.id ?? ""),
    worldId: String(env?.worldId ?? runtimeGame?.world?.id ?? ""),
    userRole: String(env?.userRole ?? resolveUserRoleLabel(viewer)),
    data: safeData
  };
}
