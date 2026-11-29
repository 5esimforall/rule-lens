// @ts-check

/**
 * Ownership provenance and Foundry V13.351 canvas visibility evaluator.
 * Models exact user ownership resolution (GM bypass, banned, compendium role
 * including JournalEntry upgrade, explicit user, doc default, embedded parent
 * delegation, and static folder note) plus placeable visibility chains with
 * exact vs estimated fidelity tracking.
 */

import {hasPermission} from "./access.mjs";
import {OWNERSHIP_LEVELS, USER_ROLES, getOwnershipLevelLabel} from "./constants.mjs";

/** @typedef {import('../../types/api.d.ts').CanvasVisibilityEntry} CanvasVisibilityEntry */
/** @typedef {import('../../types/api.d.ts').EstimationFidelity} EstimationFidelity */
/** @typedef {import('../../types/api.d.ts').OwnershipEntry} OwnershipEntry */
/** @typedef {import('../../types/api.d.ts').OwnershipSource} OwnershipSource */

const PLACEABLE_DOC_NAMES = new Set([
  "Token",
  "Tile",
  "Drawing",
  "MeasuredTemplate",
  "Note",
  "Wall",
  "Region"
]);

const DOOR_SECRET = 2;
const REGION_LAYER = 0;
const REGION_GAMEMASTER = 1;
const REGION_ALWAYS = 2;

/**
 * Test whether a user holds at least a named role.
 * @param {any} user
 * @param {string} roleKey
 * @returns {boolean}
 */
function userHasRole(user, roleKey) {
  if (!user) return false;
  if (typeof user.hasRole === "function") return Boolean(user.hasRole(roleKey));
  const userRole = Number(user.role ?? USER_ROLES.NONE);
  const required = USER_ROLES[roleKey] ?? (Number.isFinite(Number(roleKey)) ? Number(roleKey) : USER_ROLES.GAMEMASTER);
  return userRole >= required;
}

/**
 * Format a parent/delegate factor description string.
 * @param {any} delegateDoc
 * @returns {string}
 */
function formatDelegateFactor(delegateDoc) {
  const docName = delegateDoc?.documentName ?? delegateDoc?.constructor?.documentName ?? "Document";
  const label = delegateDoc?.name ?? delegateDoc?.id ?? delegateDoc?.uuid ?? "";
  const uuid = delegateDoc?.uuid ?? "";
  return uuid ? `parent:${docName}:${uuid}:${label}` : `parent:${docName}:${label}`;
}

/**
 * Resolve the effective ownership level and provenance chain for a single user.
 * @param {any} doc
 * @param {any} user
 * @param {any} env
 * @param {Set<any>} [visited]
 * @returns {{ effectiveLevel: number, source: OwnershipSource, factors: string[] }}
 */
function resolveDocumentOwnership(doc, user, env, visited = new Set()) {
  if (!doc || !user) {
    return {effectiveLevel: OWNERSHIP_LEVELS.NONE, source: "none", factors: ["missingDocumentOrUser"]};
  }
  if (visited.has(doc)) {
    return {effectiveLevel: OWNERSHIP_LEVELS.NONE, source: "none", factors: ["cyclicParent"]};
  }
  visited.add(doc);

  if (user.isGM) {
    return {effectiveLevel: OWNERSHIP_LEVELS.OWNER, source: "gmBypass", factors: ["gmBypass"]};
  }
  if (user.isBanned) {
    return {effectiveLevel: OWNERSHIP_LEVELS.NONE, source: "banned", factors: ["banned"]};
  }

  const docName = doc.documentName ?? doc.constructor?.documentName ?? "";

  // Compendium ownership check (Foundry Document#getUserLevel checks this.pack first).
  if (doc.pack || doc.inCompendium) {
    const pack = doc.compendium
      ?? (doc.pack ? (env?.packs?.get?.(doc.pack) ?? (typeof game !== "undefined" ? game.packs?.get?.(doc.pack) : undefined)) : null);
    let level = Number(OWNERSHIP_LEVELS.NONE);
    /** @type {string[]} */
    const factors = [];
    if (pack?.ownership && typeof pack.ownership === "object") {
      for (const [roleKey, levelVal] of Object.entries(pack.ownership)) {
        if (!userHasRole(user, roleKey)) continue;
        const numeric = typeof levelVal === "number"
          ? levelVal
          : (OWNERSHIP_LEVELS[/** @type {keyof typeof OWNERSHIP_LEVELS} */ (levelVal)] ?? OWNERSHIP_LEVELS.NONE);
        if (numeric >= level) {
          level = Math.max(level, numeric);
          factors.push(`compendiumRole:${roleKey}->${getOwnershipLevelLabel(numeric)}`);
        }
      }
    }
    if (docName === "JournalEntry" && level === OWNERSHIP_LEVELS.LIMITED) {
      level = OWNERSHIP_LEVELS.OBSERVER;
      factors.push("compendiumJournalUpgrade:LIMITED->OBSERVER");
    }
    if (!factors.length) factors.push("compendiumNoMatchingRole");
    return {effectiveLevel: level, source: "compendiumRole", factors};
  }

  // Embedded/linked delegations matching Foundry V13.351 document overrides.
  if (docName === "Token" && doc.actor) {
    const inner = resolveDocumentOwnership(doc.actor, user, env, visited);
    return {
      effectiveLevel: inner.effectiveLevel,
      source: "parentInherit",
      factors: [formatDelegateFactor(doc.actor), ...inner.factors]
    };
  }

  if (docName === "Combatant" && doc.actor) {
    const inner = resolveDocumentOwnership(doc.actor, user, env, visited);
    return {
      effectiveLevel: inner.effectiveLevel,
      source: "parentInherit",
      factors: [formatDelegateFactor(doc.actor), ...inner.factors]
    };
  }

  if (docName === "Note") {
    const noteTarget = doc.page ?? doc.entry ?? null;
    if (noteTarget) {
      const inner = resolveDocumentOwnership(noteTarget, user, env, visited);
      return {
        effectiveLevel: inner.effectiveLevel,
        source: "parentInherit",
        factors: [formatDelegateFactor(noteTarget), ...inner.factors]
      };
    }
    const canCreate = Boolean(user.hasPermission?.("NOTE_CREATE") || user.can?.("NOTE_CREATE"));
    return {
      effectiveLevel: canCreate ? OWNERSHIP_LEVELS.OWNER : OWNERSHIP_LEVELS.NONE,
      source: "none",
      factors: [canCreate ? "noteCreatePermission" : "noteWithoutEntry"]
    };
  }

  if (docName === "Item" && doc.parent) {
    const inner = resolveDocumentOwnership(doc.parent, user, env, visited);
    return {
      effectiveLevel: inner.effectiveLevel,
      source: "parentInherit",
      factors: [formatDelegateFactor(doc.parent), ...inner.factors]
    };
  }

  // Standard Document#getUserLevel checks ownership[user.id] ?? ownership.default.
  if (doc.ownership && typeof doc.ownership === "object") {
    const userId = user.id ?? "";
    if (userId && Object.hasOwn(doc.ownership, userId)) {
      const level = Number(doc.ownership[userId]);
      if (level !== OWNERSHIP_LEVELS.INHERIT) {
        return {
          effectiveLevel: level,
          source: "userExplicit",
          factors: [`userExplicit:${userId}=${getOwnershipLevelLabel(level)}`]
        };
      }
      if (doc.parent) {
        const inner = resolveDocumentOwnership(doc.parent, user, env, visited);
        return {
          effectiveLevel: inner.effectiveLevel,
          source: "parentInherit",
          factors: [`userExplicit:INHERIT`, formatDelegateFactor(doc.parent), ...inner.factors]
        };
      }
    }

    if (Object.hasOwn(doc.ownership, "default")) {
      const level = Number(doc.ownership.default);
      if (level !== OWNERSHIP_LEVELS.INHERIT) {
        return {
          effectiveLevel: level,
          source: "docDefault",
          factors: [`docDefault=${getOwnershipLevelLabel(level)}`]
        };
      }
      if (doc.parent) {
        const inner = resolveDocumentOwnership(doc.parent, user, env, visited);
        return {
          effectiveLevel: inner.effectiveLevel,
          source: "parentInherit",
          factors: [`docDefault:INHERIT`, formatDelegateFactor(doc.parent), ...inner.factors]
        };
      }
    }
  }

  if (doc.parent) {
    const inner = resolveDocumentOwnership(doc.parent, user, env, visited);
    return {
      effectiveLevel: inner.effectiveLevel,
      source: "parentInherit",
      factors: [formatDelegateFactor(doc.parent), ...inner.factors]
    };
  }

  return {effectiveLevel: OWNERSHIP_LEVELS.NONE, source: "none", factors: ["noOwnership"]};
}

/**
 * Explain document ownership resolution for one or more users.
 * @param {any} doc
 * @param {Iterable<any>} users
 * @param {any} [env]
 * @returns {OwnershipEntry[]}
 */
export function explainOwnership(doc, users, env = {}) {
  const userList = Array.from(users ?? []).filter(Boolean);
  return userList.map(user => {
    const resolved = resolveDocumentOwnership(doc, user, env);
    return {
      userId: String(user.id ?? ""),
      userName: String(user.name ?? user.id ?? ""),
      role: Number(user.role ?? USER_ROLES.NONE),
      effectiveLevel: resolved.effectiveLevel,
      levelLabel: getOwnershipLevelLabel(resolved.effectiveLevel),
      source: resolved.source,
      factors: resolved.factors
    };
  });
}

/**
 * Normalize special status effect IDs with Foundry V13 defaults.
 * @param {any} env
 */
function getSpecialStatusEffects(env) {
  const configured = env?.specialStatusEffects ?? (typeof CONFIG !== "undefined" ? CONFIG.specialStatusEffects : undefined) ?? {};
  return {
    BLIND: configured.BLIND ?? "blind",
    INVISIBLE: configured.INVISIBLE ?? "invisible",
    BURROW: configured.BURROW ?? "burrow",
    FLY: configured.FLY ?? "fly",
    HOVER: configured.HOVER ?? "hover"
  };
}

/**
 * Test whether a token document (or placeable) currently has a status effect ID.
 * @param {any} tokenDoc
 * @param {string} statusId
 * @returns {boolean}
 */
function tokenHasStatus(tokenDoc, statusId) {
  if (!tokenDoc || !statusId) return false;
  if (typeof tokenDoc.hasStatusEffect === "function") return Boolean(tokenDoc.hasStatusEffect(statusId));
  if (tokenDoc.statuses && typeof tokenDoc.statuses.has === "function") return tokenDoc.statuses.has(statusId);
  if (Array.isArray(tokenDoc.statuses)) return tokenDoc.statuses.includes(statusId);
  if (tokenDoc.actor?.statuses && typeof tokenDoc.actor.statuses.has === "function") {
    return tokenDoc.actor.statuses.has(statusId);
  }
  return false;
}

/**
 * Convert grid units to canvas pixel radius using Token#getLightRadius or scene dimensions.
 * @param {number} rangeUnits
 * @param {any} observerPlaceable
 * @param {any} canvasObj
 * @returns {number}
 */
function resolveRadiusPixels(rangeUnits, observerPlaceable, canvasObj) {
  if (!Number.isFinite(rangeUnits)) return Infinity;
  if (rangeUnits <= 0) return 0;
  if (typeof observerPlaceable?.getLightRadius === "function") {
    return observerPlaceable.getLightRadius(rangeUnits);
  }
  const dims = canvasObj?.dimensions;
  if (dims && typeof dims.distancePixels === "number" && dims.distancePixels > 0) {
    return rangeUnits * dims.distancePixels;
  }
  const gridSize = Number(dims?.size ?? canvasObj?.scene?.grid?.size ?? 100);
  const gridDist = Number(dims?.distance ?? canvasObj?.scene?.grid?.distance ?? 5);
  return (rangeUnits / (gridDist || 5)) * gridSize;
}

/**
 * Compute center point of a TokenDocument / Token.
 * @param {any} tokenDoc
 * @param {any} placeable
 * @param {any} canvasObj
 * @returns {{ x: number, y: number, elevation: number }}
 */
function getTokenCenter(tokenDoc, placeable, canvasObj) {
  if (placeable?.center && typeof placeable.center.x === "number") {
    return {
      x: placeable.center.x,
      y: placeable.center.y,
      elevation: Number(tokenDoc?.elevation ?? placeable.center.elevation ?? 0)
    };
  }
  const size = typeof tokenDoc?.getSize === "function" ? tokenDoc.getSize() : null;
  const gridSize = Number(canvasObj?.dimensions?.size ?? canvasObj?.scene?.grid?.size ?? 100);
  const w = Number(size?.width ?? ((tokenDoc?.width ?? 1) * gridSize));
  const h = Number(size?.height ?? ((tokenDoc?.height ?? 1) * gridSize));
  return {
    x: Number(tokenDoc?.x ?? 0) + (w / 2),
    y: Number(tokenDoc?.y ?? 0) + (h / 2),
    elevation: Number(tokenDoc?.elevation ?? 0)
  };
}

/**
 * Build tolerance test points matching CanvasVisibility#_createVisibilityTestConfig.
 * @param {{ x: number, y: number, elevation?: number }} point
 * @param {number} tolerance
 */
function buildTestPoints(point, tolerance) {
  const t = Number(tolerance ?? 0);
  const offsets = t > 0
    ? [[0, 0], [-t, -t], [-t, t], [t, t], [t, -t], [-t, 0], [t, 0], [0, -t], [0, t]]
    : [[0, 0]];
  return offsets.map(([dx, dy]) => ({
    x: point.x + dx,
    y: point.y + dy,
    elevation: point.elevation ?? 0
  }));
}

/**
 * Test whether a point is within sight angle of a vision origin.
 * @param {{ x: number, y: number }} origin
 * @param {{ x: number, y: number }} point
 * @param {{ angle?: number, rotation?: number, externalRadius?: number }} sightData
 * @returns {boolean}
 */
function withinAngle(origin, point, sightData) {
  const angle = Number(sightData?.angle ?? 360);
  if (angle >= 360) return true;
  const rotation = Number(sightData?.rotation ?? 0);
  const externalRadius = Number(sightData?.externalRadius ?? 0);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  if ((dx * dx) + (dy * dy) <= (externalRadius * externalRadius)) return true;
  const aMin = rotation + 90 - (angle / 2);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return (((deg - aMin) % 360) + 360) % 360 <= angle;
}

/**
 * Test whether a point falls inside any active light source.
 * @param {{ x: number, y: number }} point
 * @param {any[]} lightSources
 * @param {any} canvasObj
 * @returns {boolean}
 */
function isPointInsideLight(point, lightSources, canvasObj) {
  if (typeof canvasObj?.effects?.testInsideLight === "function") {
    return Boolean(canvasObj.effects.testInsideLight(point));
  }
  for (const ls of lightSources) {
    if (!ls?.active) continue;
    if (ls.shape && typeof ls.shape.contains === "function") {
      if (ls.shape.contains(point.x, point.y)) return true;
      continue;
    }
    const lx = ls.x ?? ls.data?.x ?? 0;
    const ly = ls.y ?? ls.data?.y ?? 0;
    const radius = ls.radius ?? ls.data?.radius ?? ls.data?.bright ?? ls.data?.dim ?? 0;
    const dx = point.x - lx;
    const dy = point.y - ly;
    if (((dx * dx) + (dy * dy)) <= (radius * radius)) return true;
  }
  return false;
}

/**
 * Test collision using polygonBackends.sight or visionSource.los.
 * @param {any} sourceObj
 * @param {{ x: number, y: number }} origin
 * @param {{ x: number, y: number }} point
 * @param {boolean} useAngle
 * @param {boolean} bypassWalls
 * @param {any} sightBackend
 * @returns {boolean} True if line-of-sight is clear.
 */
function testSightLOS(sourceObj, origin, point, useAngle, bypassWalls, sightBackend) {
  if (bypassWalls) {
    return !useAngle || withinAngle(origin, point, sourceObj.data ?? {});
  }
  if (sourceObj.blinded?.darkness) return false;
  const angle = Number(sourceObj.data?.angle ?? 360);
  if (useAngle && angle < 360 && sourceObj.los && typeof sourceObj.los.contains === "function") {
    return Boolean(sourceObj.los.contains(point.x, point.y));
  }
  if (useAngle && !withinAngle(origin, point, sourceObj.data ?? {})) {
    return false;
  }
  if (typeof sightBackend?.testCollision === "function") {
    const blocked = Boolean(sightBackend.testCollision(origin, point, {
      type: "sight",
      mode: "any",
      source: sourceObj,
      useThreshold: true
    }));
    return !blocked;
  }
  if (sourceObj.los && typeof sourceObj.los.contains === "function") {
    return Boolean(sourceObj.los.contains(point.x, point.y));
  }
  return true;
}

/**
 * Check detection mode `_canDetect` semantics matching Foundry V13.351 subclasses.
 * @param {string} modeId
 * @param {any} dm
 * @param {any} sourceObj
 * @param {any} targetDoc
 * @param {boolean} isTokenTarget
 * @param {ReturnType<typeof getSpecialStatusEffects>} special
 * @returns {{ ok: boolean, reason: string }}
 */
function checkDetectionCanDetect(modeId, dm, sourceObj, targetDoc, isTokenTarget, special) {
  const srcDoc = sourceObj.object?.document ?? sourceObj.document;
  if (dm && typeof dm._canDetect === "function" && sourceObj.object && (sourceObj.los || sourceObj._isLive)) {
    try {
      const targetArg = isTokenTarget ? (targetDoc?.object ?? {document: targetDoc}) : null;
      if (targetArg || !isTokenTarget) {
        const res = dm._canDetect(sourceObj, targetArg);
        if (!res) return {ok: false, reason: `${modeId}:cannotDetect`};
      }
    } catch {
      // Fallback to pure status checks below when mock doesn't match Token class.
    }
  }

  const modeType = dm?.type ?? (modeId === "feelTremor" ? "move" : "sight");
  const isSight = modeType === "sight" || modeType === 0;
  const checksWalls = dm?.walls !== undefined ? Boolean(dm.walls) : modeId !== "feelTremor";

  if (modeId === "feelTremor") {
    if (!isTokenTarget) return {ok: false, reason: "feelTremor:requiresToken"};
    if (tokenHasStatus(targetDoc, special.FLY) || tokenHasStatus(targetDoc, special.HOVER)) {
      return {ok: false, reason: "feelTremor:targetFlyingOrHovering"};
    }
    return {ok: true, reason: "ok"};
  }

  if (modeId === "seeInvisibility" || modeId === "senseInvisibility") {
    if (!isTokenTarget) return {ok: false, reason: `${modeId}:requiresToken`};
    if (!tokenHasStatus(targetDoc, special.INVISIBLE)) {
      return {ok: false, reason: `${modeId}:targetNotInvisible`};
    }
    if (isSight && tokenHasStatus(srcDoc, special.BLIND)) {
      return {ok: false, reason: `${modeId}:sourceBlinded`};
    }
    if (checksWalls && (tokenHasStatus(srcDoc, special.BURROW) || tokenHasStatus(targetDoc, special.BURROW))) {
      return {ok: false, reason: `${modeId}:burrowing`};
    }
    return {ok: true, reason: "ok"};
  }

  if (modeId === "senseAll") {
    if (!isTokenTarget) return {ok: false, reason: "senseAll:requiresToken"};
    if (isSight && tokenHasStatus(srcDoc, special.BLIND)) {
      return {ok: false, reason: "senseAll:sourceBlinded"};
    }
    if (checksWalls && (tokenHasStatus(srcDoc, special.BURROW) || tokenHasStatus(targetDoc, special.BURROW))) {
      return {ok: false, reason: "senseAll:burrowing"};
    }
    return {ok: true, reason: "ok"};
  }

  // basicSight / lightPerception / generic sight or detection mode.
  if (isSight && tokenHasStatus(srcDoc, special.BLIND)) {
    return {ok: false, reason: `${modeId}:sourceBlinded`};
  }
  if (checksWalls && tokenHasStatus(srcDoc, special.BURROW)) {
    return {ok: false, reason: `${modeId}:sourceBurrowing`};
  }
  if (isTokenTarget) {
    if (isSight && tokenHasStatus(targetDoc, special.INVISIBLE)) {
      return {ok: false, reason: `${modeId}:targetInvisible`};
    }
    if (checksWalls && tokenHasStatus(targetDoc, special.BURROW)) {
      return {ok: false, reason: `${modeId}:targetBurrowing`};
    }
  }
  return {ok: true, reason: "ok"};
}

/**
 * Evaluate CanvasVisibility#testVisibility across light sources, basicSight/lightPerception,
 * and special detection modes for a set of test points.
 * @param {{
 *   points: Array<{ x: number, y: number, elevation?: number }>,
 *   targetDoc: any,
 *   targetPlaceable: any,
 *   isTokenTarget: boolean,
 *   user: any,
 *   visionSources: any[],
 *   lightSources: any[],
 *   canvasObj: any,
 *   env: any,
 *   steps: string[]
 * }} params
 * @returns {{ visible: boolean, decisiveFactor: string }}
 */
function runVisibilityTests({
  points,
  targetDoc,
  targetPlaceable,
  isTokenTarget,
  user,
  visionSources,
  lightSources,
  canvasObj,
  env,
  steps
}) {
  const activeVisionSources = visionSources.filter(s => s && s.active !== false);
  if (!activeVisionSources.length) {
    const gmVisible = Boolean(user.isGM);
    steps.push(`activeVisionSources:0 -> ${gmVisible ? "gmVisible" : "hiddenFromNonGM"}`);
    return {visible: gmVisible, decisiveFactor: "noActiveVisionSources"};
  }

  const special = getSpecialStatusEffects(env);
  const runtimeConfig = typeof CONFIG !== "undefined" ? CONFIG : undefined;
  const detectionModesConfig = env?.detectionModes
    ?? runtimeConfig?.Canvas?.detectionModes
    ?? {};
  const sightBackend = env?.sightBackend
    ?? runtimeConfig?.Canvas?.polygonBackends?.sight
    ?? null;

  // Stage 1: Vision-granting light sources.
  for (const ls of lightSources) {
    if (!ls?.active || !(ls.data?.vision || ls.vision)) continue;
    let lit = false;
    if (typeof ls.testVisibility === "function") {
      lit = Boolean(ls.testVisibility({
        object: targetPlaceable ?? targetDoc,
        tests: points.map(point => ({point, los: new Map()}))
      }));
    } else {
      const lx = ls.x ?? ls.data?.x ?? 0;
      const ly = ls.y ?? ls.data?.y ?? 0;
      const radius = ls.radius ?? ls.data?.radius ?? 0;
      lit = points.some(p => {
        const dx = p.x - lx;
        const dy = p.y - ly;
        if (((dx * dx) + (dy * dy)) > (radius * radius)) return false;
        return typeof sightBackend?.testCollision === "function"
          ? !sightBackend.testCollision({x: lx, y: ly}, p, {type: "light", mode: "any"})
          : true;
      });
    }
    steps.push(`lightSourceVision:${ls.object?.id ?? ls.id ?? "light"}=${lit}`);
    if (lit) {
      return {visible: true, decisiveFactor: "lightSourceVision"};
    }
  }

  // Filter sources matching scene buffer vs interior rule.
  const sr = canvasObj?.dimensions?.sceneRect;
  const primaryPoint = points[0];
  const inBuffer = sr && typeof sr.contains === "function"
    ? !sr.contains(primaryPoint.x, primaryPoint.y)
    : false;
  const scopedSources = sr && typeof sr.contains === "function"
    ? activeVisionSources.filter(s => {
      const sx = s.x ?? s.origin?.x ?? s.data?.x ?? 0;
      const sy = s.y ?? s.origin?.y ?? s.data?.y ?? 0;
      return inBuffer !== sr.contains(sx, sy);
    })
    : activeVisionSources;

  /** @param {any} sourceObj */
  const sourceLabel = sourceObj => String(
    sourceObj?._rlLabel ?? sourceObj?.object?.document?.name ?? sourceObj?.object?.name ?? sourceObj?.object?.id ?? "vision"
  );
  /** @param {any} sourceObj */
  const isLiveSource = sourceObj => Boolean(sourceObj?.los || sourceObj?._isLive);

  /**
   * @param {any} sourceObj
   * @param {any} mode
   * @param {any} dm
   */
  const evalSingleMode = (sourceObj, mode, dm) => {
    const label = sourceLabel(sourceObj);
    const modeId = String(mode.id ?? "");
    if (mode.enabled === false) {
      steps.push(`${label}:${modeId}=disabled`);
      return false;
    }
    const can = checkDetectionCanDetect(modeId, dm, sourceObj, targetDoc, isTokenTarget, special);
    if (!can.ok) {
      steps.push(`${label}:${can.reason}`);
      return false;
    }
    if (isLiveSource(sourceObj) && typeof dm?.testVisibility === "function" && targetPlaceable) {
      try {
        const config = {
          object: targetPlaceable,
          tests: points.map(point => ({point, los: new Map()}))
        };
        const hit = Boolean(dm.testVisibility(sourceObj, mode, config));
        steps.push(`${label}:${modeId}=${hit}`);
        return hit;
      } catch {
        // Fall through to pure geometric check if live mock is partial.
      }
    }
    const origin = sourceObj.origin ?? {
      x: sourceObj.x ?? sourceObj.data?.x ?? 0,
      y: sourceObj.y ?? sourceObj.data?.y ?? 0
    };
    const rangeUnits = mode.range === undefined ? Infinity : Number(mode.range);
    if (rangeUnits <= 0) {
      steps.push(`${label}:${modeId}:range<=0`);
      return false;
    }
    const radiusPx = rangeUnits === Infinity
      ? Infinity
      : resolveRadiusPixels(rangeUnits, sourceObj.object, canvasObj);
    const bypassWalls = dm?.walls === false || modeId === "feelTremor";
    const useAngle = dm?.angle !== false;

    let anyInRange = false;
    let anyClearLOS = false;
    let anyInLight = modeId !== "lightPerception";

    for (const p of points) {
      const dx = p.x - origin.x;
      const dy = p.y - origin.y;
      if (radiusPx !== Infinity && ((dx * dx) + (dy * dy)) > (radiusPx * radiusPx)) continue;
      anyInRange = true;
      if (!testSightLOS(sourceObj, origin, p, useAngle, bypassWalls, sightBackend)) continue;
      anyClearLOS = true;
      if (modeId === "lightPerception") {
        if (!isPointInsideLight(p, lightSources, canvasObj)) {
          anyInLight = false;
          continue;
        }
        anyInLight = true;
      }
      steps.push(`${label}:${modeId}=true`);
      return true;
    }

    if (!anyInRange) steps.push(`${label}:${modeId}:outOfRange`);
    else if (!anyClearLOS) steps.push(`${label}:${modeId}:blockedByWallOrAngle`);
    else if (!anyInLight) steps.push(`${label}:${modeId}:notInLight`);
    else steps.push(`${label}:${modeId}=false`);
    return false;
  };

  // Stage 2: Basic Sight & Light Perception.
  for (const sourceObj of scopedSources) {
    const srcDoc = sourceObj.object?.document ?? sourceObj.document;
    const isBlinded = Boolean(sourceObj.isBlinded) || tokenHasStatus(srcDoc, special.BLIND);
    if (isBlinded) {
      steps.push(`${sourceLabel(sourceObj)}:blinded`);
      continue;
    }
    /** @type {any[]} */
    const modes = srcDoc?.detectionModes ?? [];
    const basicMode = modes.find(m => m.id === "basicSight");
    if (basicMode && evalSingleMode(sourceObj, basicMode, detectionModesConfig.basicSight)) {
      return {visible: true, decisiveFactor: "basicSight"};
    }
    const lightMode = modes.find(m => m.id === "lightPerception");
    if (lightMode && evalSingleMode(sourceObj, lightMode, detectionModesConfig.lightPerception)) {
      return {visible: true, decisiveFactor: "lightPerception"};
    }
  }

  // Stage 3: Special Detection Modes (Tokens only).
  if (!isTokenTarget) {
    steps.push("specialDetectionModes:skippedNonToken");
    return {visible: false, decisiveFactor: "blockedOrOutOfRange"};
  }

  for (const sourceObj of scopedSources) {
    const srcDoc = sourceObj.object?.document ?? sourceObj.document;
    for (const mode of srcDoc?.detectionModes ?? []) {
      if (mode.id === "basicSight" || mode.id === "lightPerception") continue;
      const dm = detectionModesConfig[mode.id];
      if (evalSingleMode(sourceObj, mode, dm)) {
        return {visible: true, decisiveFactor: `detectionMode:${mode.id}`};
      }
    }
  }

  return {visible: false, decisiveFactor: "blockedOrOutOfRange"};
}

/**
 * Collect observer vision sources for either live self view or GM cross-user estimation.
 * @param {any} user
 * @param {boolean} isSelf
 * @param {any} canvasObj
 * @param {any} targetScene
 * @param {any} env
 * @returns {{ sources: any[], observerTokens: string[] }}
 */
function gatherVisionSourcesForUser(user, isSelf, canvasObj, targetScene, env) {
  if (isSelf) {
    const sources = Array.from(canvasObj?.effects?.visionSources ?? []).filter(s => s && s.active !== false);
    const observerTokens = sources
      .map(s => String(s.object?.document?.name ?? s.object?.document?.id ?? s.object?.name ?? s.object?.id ?? "vision"))
      .filter(Boolean);
    return {sources, observerTokens};
  }

  if (user.isGM) {
    return {sources: [], observerTokens: []};
  }

  const placeables = canvasObj?.tokens?.placeables ?? [];
  const sceneTokens = targetScene?.tokens ?? [];
  /** @type {Array<{ doc: any, obj: any }>} */
  const candidates = [];
  if (placeables.length) {
    for (const obj of placeables) {
      if (obj?.document) candidates.push({doc: obj.document, obj});
    }
  } else {
    for (const doc of sceneTokens) {
      if (doc) candidates.push({doc, obj: doc.object ?? null});
    }
  }

  const special = getSpecialStatusEffects(env);
  const sources = [];
  const observerTokens = [];
  for (const {doc, obj} of candidates) {
    if (doc.hidden) continue;
    const hasSight = Boolean(doc.sight?.enabled ?? obj?.hasSight);
    if (!hasSight) continue;
    if (!hasPermission(doc, user, "OBSERVER")) continue;
    const center = getTokenCenter(doc, obj, canvasObj);
    const label = String(doc.name ?? doc.id ?? "token");
    observerTokens.push(label);
    sources.push({
      _isLive: false,
      _rlLabel: label,
      active: true,
      x: center.x,
      y: center.y,
      origin: {x: center.x, y: center.y},
      object: obj ?? {document: doc},
      document: doc,
      isBlinded: tokenHasStatus(doc, special.BLIND),
      data: {
        x: center.x,
        y: center.y,
        angle: doc.sight?.angle ?? 360,
        rotation: doc.rotation ?? 0,
        externalRadius: 0
      },
      los: null
    });
  }
  return {sources, observerTokens};
}

/**
 * Evaluate Token canvas visibility for a single user.
 * @param {any} doc
 * @param {any} placeable
 * @param {any} user
 * @param {boolean} isSelf
 * @param {any} canvasObj
 * @param {any} targetScene
 * @param {any} env
 * @returns {CanvasVisibilityEntry}
 */
function evaluateTokenVisibility(doc, placeable, user, isSelf, canvasObj, targetScene, env) {
  /** @type {EstimationFidelity} */
  const fidelity = isSelf ? "exact" : "estimated";
  /** @type {string[]} */
  const steps = [];
  if (fidelity === "estimated") {
    steps.push("estimationNote:remoteSelectionNotSynced");
  }

  if (doc.hidden && !user.isGM) {
    steps.push("hidden:true -> hiddenFromNonGM");
    return {
      userId: String(user.id ?? ""),
      visible: false,
      fidelity,
      decisiveFactor: "hiddenFromNonGM",
      steps,
      observerTokens: []
    };
  }
  steps.push(`hidden:${Boolean(doc.hidden)}`);

  const tokenVision = canvasObj?.visibility?.tokenVision ?? targetScene?.tokenVision ?? true;
  if (!tokenVision) {
    steps.push("tokenVision:false -> alwaysVisible");
    return {
      userId: String(user.id ?? ""),
      visible: true,
      fidelity,
      decisiveFactor: "tokenVisionDisabled",
      steps,
      observerTokens: []
    };
  }
  steps.push("tokenVision:true");

  if (isSelf && (placeable?.controlled || placeable?.vision?.active)) {
    const tokenLabel = String(doc.name ?? doc.id ?? "self");
    steps.push(placeable?.controlled ? "controlled:true" : "ownVision:active");
    return {
      userId: String(user.id ?? ""),
      visible: true,
      fidelity,
      decisiveFactor: "controlledOrOwnVision",
      steps,
      observerTokens: [tokenLabel]
    };
  }

  const {sources, observerTokens} = gatherVisionSourcesForUser(user, isSelf, canvasObj, targetScene, env);

  if (!isSelf && !user.isGM && !doc.hidden && doc.sight?.enabled && hasPermission(doc, user, "OBSERVER")) {
    steps.push("ownVision:observerNonHiddenToken");
    return {
      userId: String(user.id ?? ""),
      visible: true,
      fidelity,
      decisiveFactor: "controlledOrOwnVision",
      steps,
      observerTokens
    };
  }

  const center = getTokenCenter(doc, placeable, canvasObj);
  const size = typeof doc.getSize === "function" ? doc.getSize() : null;
  const gridSize = Number(canvasObj?.dimensions?.size ?? canvasObj?.scene?.grid?.size ?? 100);
  const w = Number(size?.width ?? ((doc.width ?? 1) * gridSize));
  const h = Number(size?.height ?? ((doc.height ?? 1) * gridSize));
  const tolerance = Math.min(w, h) / 4;
  const points = buildTestPoints(center, tolerance);
  const lightSources = Array.from(canvasObj?.effects?.lightSources ?? []);

  const result = runVisibilityTests({
    points,
    targetDoc: doc,
    targetPlaceable: placeable,
    isTokenTarget: true,
    user,
    visionSources: sources,
    lightSources,
    canvasObj,
    env,
    steps
  });

  return {
    userId: String(user.id ?? ""),
    visible: result.visible,
    fidelity,
    decisiveFactor: result.decisiveFactor,
    steps,
    observerTokens
  };
}

/**
 * Evaluate canvas visibility for placeables (Token, Tile, Drawing, MeasuredTemplate, Note, Door/Wall, Region).
 * Returns null for non-canvas documents and { status: "sceneNotViewed" } if not on the viewed scene.
 * @param {any} target
 * @param {Iterable<any>} users
 * @param {any} viewer
 * @param {any} [env]
 * @returns {CanvasVisibilityEntry[] | { status: "sceneNotViewed" } | null}
 */
export function explainCanvasVisibility(target, users, viewer, env = {}) {
  const doc = target?.document ?? target?.doc ?? target ?? null;
  const placeable = target?.document ? target : (target?.placeable ?? doc?.object ?? null);
  if (!doc) return null;

  const docName = String(doc.documentName ?? doc.constructor?.documentName ?? "");
  const isDoorControl = target?.constructor?.name === "DoorControl" || (docName === "Wall" && Number(doc.door ?? 0) > 0);
  if (!PLACEABLE_DOC_NAMES.has(docName) && !isDoorControl) {
    return null;
  }
  if (docName === "Wall" && !isDoorControl) {
    return null;
  }

  const canvasObj = env?.canvas ?? (typeof canvas !== "undefined" ? canvas : undefined);
  const targetScene = doc.parent ?? placeable?.scene ?? doc.scene ?? null;
  const activeScene = canvasObj?.scene ?? null;
  const sceneMismatch = Boolean(
    targetScene && activeScene && targetScene !== activeScene && targetScene.id !== activeScene.id
  );
  if (!canvasObj?.ready || !activeScene || sceneMismatch) {
    return {status: "sceneNotViewed"};
  }

  const userList = Array.from(users ?? []).filter(Boolean);
  const viewerId = viewer?.id ?? null;
  const tokenVision = canvasObj?.visibility?.tokenVision ?? targetScene?.tokenVision ?? true;
  const lightSources = Array.from(canvasObj?.effects?.lightSources ?? []);

  return userList.map(user => {
    const isSelf = Boolean(viewerId && user.id === viewerId && !env?.forceEstimated);
    /** @type {EstimationFidelity} */
    const fidelity = isSelf ? "exact" : "estimated";
    /** @type {string[]} */
    const steps = [];

    if (docName === "Token") {
      return evaluateTokenVisibility(doc, placeable, user, isSelf, canvasObj, targetScene, env);
    }

    if (docName === "Tile") {
      const visible = !doc.hidden || Boolean(user.isGM);
      const decisiveFactor = !doc.hidden ? "notHidden" : (user.isGM ? "gmBypass" : "hiddenFromNonGM");
      steps.push(`hidden:${Boolean(doc.hidden)}`, `decisive:${decisiveFactor}`);
      return {userId: String(user.id ?? ""), visible, fidelity, decisiveFactor, steps, observerTokens: []};
    }

    if (docName === "Drawing" || docName === "MeasuredTemplate") {
      const isAuthor = isSelf && typeof doc.isAuthor === "boolean"
        ? doc.isAuthor
        : (doc.author?.id === user.id || doc.author === user.id || Boolean(placeable?.isAuthor && isSelf));
      const visible = !doc.hidden || isAuthor || Boolean(user.isGM);
      const decisiveFactor = !doc.hidden
        ? "notHidden"
        : (user.isGM ? "gmBypass" : (isAuthor ? "authorBypass" : "hiddenFromNonGM"));
      steps.push(`hidden:${Boolean(doc.hidden)}`, `isAuthor:${isAuthor}`, `decisive:${decisiveFactor}`);
      return {userId: String(user.id ?? ""), visible, fidelity, decisiveFactor, steps, observerTokens: []};
    }

    if (docName === "Region") {
      const vis = Number(doc.visibility ?? REGION_LAYER);
      if (vis === REGION_ALWAYS) {
        steps.push("regionVisibility:ALWAYS");
        return {userId: String(user.id ?? ""), visible: true, fidelity, decisiveFactor: "regionAlwaysVisible", steps, observerTokens: []};
      }
      if (vis === REGION_GAMEMASTER) {
        const visible = Boolean(user.isGM);
        const decisiveFactor = visible ? "gmBypass" : "regionGamemasterOnly";
        steps.push("regionVisibility:GAMEMASTER", `decisive:${decisiveFactor}`);
        return {userId: String(user.id ?? ""), visible, fidelity, decisiveFactor, steps, observerTokens: []};
      }
      const layerActive = Boolean(placeable?.layer?.active ?? canvasObj?.regions?.active);
      const decisiveFactor = layerActive ? "regionLayerActive" : "regionLayerInactive";
      if (!isSelf) steps.push("estimationNote:remoteLayerStateNotSynced");
      steps.push("regionVisibility:LAYER", `layerActive:${layerActive}`);
      return {userId: String(user.id ?? ""), visible: layerActive, fidelity, decisiveFactor, steps, observerTokens: []};
    }

    if (docName === "Note") {
      const accessDoc = doc.page ?? doc.entry ?? null;
      const hasLimited = accessDoc ? hasPermission(accessDoc, user, "LIMITED") : true;
      steps.push(`limitedAccess:${hasLimited}`);
      if (!hasLimited) {
        return {
          userId: String(user.id ?? ""),
          visible: false,
          fidelity,
          decisiveFactor: "lacksLimitedOwnership",
          steps,
          observerTokens: []
        };
      }
      if (!tokenVision || doc.global) {
        const decisiveFactor = !tokenVision ? "tokenVisionDisabled" : "globalMapNote";
        steps.push(`decisive:${decisiveFactor}`);
        return {
          userId: String(user.id ?? ""),
          visible: true,
          fidelity,
          decisiveFactor,
          steps,
          observerTokens: []
        };
      }
      if (fidelity === "estimated") steps.push("estimationNote:remoteSelectionNotSynced");
      const {sources, observerTokens} = gatherVisionSourcesForUser(user, isSelf, canvasObj, targetScene, env);
      const points = buildTestPoints({x: Number(doc.x ?? 0), y: Number(doc.y ?? 0), elevation: 0}, Number(doc.iconSize ?? 40) / 4);
      const res = runVisibilityTests({
        points,
        targetDoc: doc,
        targetPlaceable: placeable,
        isTokenTarget: false,
        user,
        visionSources: sources,
        lightSources,
        canvasObj,
        env,
        steps
      });
      return {
        userId: String(user.id ?? ""),
        visible: res.visible,
        fidelity,
        decisiveFactor: res.decisiveFactor,
        steps,
        observerTokens
      };
    }

    // DoorControl / Wall with door > 0
    if (!tokenVision) {
      steps.push("tokenVision:false -> alwaysVisible");
      return {
        userId: String(user.id ?? ""),
        visible: true,
        fidelity,
        decisiveFactor: "tokenVisionDisabled",
        steps,
        observerTokens: []
      };
    }
    if (Number(doc.door) === DOOR_SECRET && !user.isGM) {
      steps.push("doorType:SECRET -> hiddenFromNonGM");
      return {
        userId: String(user.id ?? ""),
        visible: false,
        fidelity,
        decisiveFactor: "secretDoor",
        steps,
        observerTokens: []
      };
    }
    if (fidelity === "estimated") steps.push("estimationNote:remoteSelectionNotSynced");
    const coords = Array.isArray(doc.c) ? doc.c : (placeable?.wall?.coords ?? [0, 0, 0, 0]);
    const [x0, y0, x1, y1] = coords.map(Number);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const dx = -(y1 - y0);
    const dy = x1 - x0;
    const norm = Math.abs(dx) + Math.abs(dy) || 1;
    const t = 3 / norm;
    const points = [
      {x: mx + (t * dx), y: my + (t * dy), elevation: 0},
      {x: mx - (t * dx), y: my - (t * dy), elevation: 0}
    ];
    const {sources, observerTokens} = gatherVisionSourcesForUser(user, isSelf, canvasObj, targetScene, env);
    const res = runVisibilityTests({
      points,
      targetDoc: doc,
      targetPlaceable: placeable,
      isTokenTarget: false,
      user,
      visionSources: sources,
      lightSources,
      canvasObj,
      env,
      steps
    });
    return {
      userId: String(user.id ?? ""),
      visible: res.visible,
      fidelity,
      decisiveFactor: res.decisiveFactor,
      steps,
      observerTokens
    };
  });
}
