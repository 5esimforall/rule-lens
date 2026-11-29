// @ts-check

/**
 * Pure ActiveEffect provenance and core anomaly analyzer.
 * Reproduces Foundry V13.351 allApplicableEffects scanning, priority sorting,
 * OVERRIDE shadowing, and core anomaly checks without mutating documents.
 */

import {ACTIVE_EFFECT_MODES, getEffectModeLabel} from "./constants.mjs";

/** @typedef {import('../../types/api.d.ts').EffectAnomaly} EffectAnomaly */
/** @typedef {import('../../types/api.d.ts').EffectChangeEntry} EffectChangeEntry */
/** @typedef {import('../../types/api.d.ts').EffectEntryStatus} EffectEntryStatus */
/** @typedef {import('../../types/api.d.ts').EffectKeyProvenance} EffectKeyProvenance */
/** @typedef {import('../../types/api.d.ts').EffectsExplanation} EffectsExplanation */

/**
 * Read a dotted property path safely without requiring Foundry runtime globals.
 * @param {any} obj
 * @param {string} path
 * @returns {unknown}
 */
export function getProperty(obj, path) {
  if (!obj || typeof obj !== "object" || !path) return undefined;
  const foundryGet = globalThis.foundry?.utils?.getProperty;
  if (typeof foundryGet === "function") return foundryGet(obj, path);
  const parts = String(path).split(".");
  let current = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[part];
  }
  return current;
}

/**
 * Test whether a dotted property path exists on an object.
 * @param {any} obj
 * @param {string} path
 * @returns {boolean}
 */
export function hasProperty(obj, path) {
  if (!obj || typeof obj !== "object" || !path) return false;
  const foundryHas = globalThis.foundry?.utils?.hasProperty;
  if (typeof foundryHas === "function") return Boolean(foundryHas(obj, path));
  const parts = String(path).split(".");
  let current = obj;
  for (const part of parts) {
    if (current == null || typeof current !== "object" || !(part in current)) return false;
    current = current[part];
  }
  return true;
}

/**
 * Collect all applicable ActiveEffects on a document (actor.effects + transferred item.effects).
 * @param {any} doc
 * @param {boolean} legacyTransferral
 * @returns {Array<{ effect: any, parentDoc: any, isTransferred: boolean }>}
 */
function collectApplicableEffects(doc, legacyTransferral) {
  /** @type {Array<{ effect: any, parentDoc: any, isTransferred: boolean }>} */
  const collected = [];
  const seen = new Set();

  for (const effect of doc?.effects ?? []) {
    if (!effect || seen.has(effect)) continue;
    seen.add(effect);
    const parentDoc = effect.parent ?? doc;
    const isTransferred = Boolean(effect.parent && effect.parent !== doc);
    collected.push({effect, parentDoc, isTransferred});
  }

  if (!legacyTransferral && doc?.items) {
    for (const item of doc.items) {
      if (!item?.effects) continue;
      for (const effect of item.effects) {
        if (!effect || !effect.transfer || seen.has(effect)) continue;
        seen.add(effect);
        collected.push({
          effect,
          parentDoc: effect.parent ?? item,
          isTransferred: true
        });
      }
    }
  }

  return collected;
}

/**
 * Read effective duration info from an ActiveEffect.
 * @param {any} effect
 * @param {number | undefined} worldTime
 * @returns {{ type: string, remaining: number | null }}
 */
function readEffectDuration(effect, worldTime) {
  const d = effect?.duration;
  if (!d || typeof d !== "object") return {type: "none", remaining: null};
  if (typeof d.type === "string" && d.type !== "none") {
    return {
      type: d.type,
      remaining: typeof d.remaining === "number" && Number.isFinite(d.remaining) ? d.remaining : null
    };
  }
  if (d.type === "none") return {type: "none", remaining: null};
  if (typeof d.seconds === "number" && Number.isFinite(d.seconds)) {
    const wt = typeof worldTime === "number" && Number.isFinite(worldTime)
      ? worldTime
      : (typeof game !== "undefined" && typeof game.time?.worldTime === "number" ? game.time.worldTime : undefined);
    if (wt !== undefined) {
      const start = Number.isFinite(d.startTime) && d.startTime ? Number(d.startTime) : wt;
      return {type: "seconds", remaining: d.seconds - (wt - start)};
    }
    return {type: "seconds", remaining: null};
  }
  if (d.rounds || d.turns) {
    return {
      type: "turns",
      remaining: typeof d.remaining === "number" && Number.isFinite(d.remaining) ? d.remaining : null
    };
  }
  return {type: "none", remaining: null};
}

/**
 * Resolve optional Truesight catalog member metadata for an origin UUID.
 * @param {string | null} originUuid
 * @param {any} truesightOpt
 * @returns {Record<string, unknown> | null}
 */
function lookupTruesightIdentity(originUuid, truesightOpt) {
  if (!originUuid) return null;
  let api = null;
  if (truesightOpt) {
    if (truesightOpt.active === false) return null;
    api = truesightOpt.api ?? (truesightOpt.catalog ? truesightOpt : null);
  } else {
    const peer = typeof game !== "undefined" ? game.modules?.get?.("truesight") : undefined;
    if (peer?.active && peer.api) api = peer.api;
  }
  const catalog = api?.catalog;
  if (!catalog || typeof catalog.getMember !== "function") return null;
  try {
    const statusObj = typeof catalog.getStatus === "function" ? catalog.getStatus() : {status: "ready"};
    if (statusObj && statusObj.status !== "ready") return null;
    const member = catalog.getMember(originUuid);
    if (!member || member.status === "not-indexed") return null;
    return {
      uuid: member.uuid ?? originUuid,
      key: member.key ?? null,
      status: member.status,
      kind: member.kind ?? null,
      rules: member.rules ?? null,
      names: Array.isArray(member.names) ? [...member.names] : [],
      identifier: member.evidence?.identifier ?? null
    };
  } catch {
    return null;
  }
}

/**
 * Resolve an ActiveEffect's origin document synchronously then asynchronously if needed.
 * @param {string | null} originUuid
 * @param {any} options
 * @returns {Promise<{ originName: string | null, originStatus: "resolved" | "none" | "compendiumPending" | "orphaned" }>}
 */
async function resolveOriginDocument(originUuid, options) {
  if (!originUuid) {
    return {originName: null, originStatus: "none"};
  }

  const syncFn = options?.resolveOriginSync
    ?? globalThis.foundry?.utils?.fromUuidSync
    ?? globalThis.fromUuidSync;
  const asyncFn = options?.resolveOrigin
    ?? globalThis.foundry?.utils?.fromUuid
    ?? globalThis.fromUuid;

  let syncDoc = null;
  if (typeof syncFn === "function") {
    try {
      syncDoc = syncFn(originUuid, {strict: false});
    } catch {
      syncDoc = null;
    }
  }

  const isCompendium = originUuid.startsWith("Compendium.");
  if (syncDoc && (!isCompendium || syncDoc.name)) {
    return {
      originName: typeof syncDoc.name === "string" ? syncDoc.name : null,
      originStatus: "resolved"
    };
  }

  if (typeof asyncFn === "function" && options?.asyncOrigin !== false) {
    let asyncDoc = null;
    try {
      asyncDoc = await asyncFn(originUuid);
    } catch {
      asyncDoc = null;
    }
    if (asyncDoc) {
      return {
        originName: typeof asyncDoc.name === "string" ? asyncDoc.name : null,
        originStatus: "resolved"
      };
    }
    return {originName: null, originStatus: "orphaned"};
  }

  if (isCompendium) {
    return {originName: null, originStatus: "compendiumPending"};
  }

  return {originName: null, originStatus: "orphaned"};
}

/**
 * Explain ActiveEffect modification provenance and anomalies for a document.
 * @param {any} doc
 * @param {{
 *   path?: string | null,
 *   legacyTransferral?: boolean,
 *   worldTime?: number,
 *   resolveOriginSync?: (uuid: string, opts?: Record<string, any>) => any,
 *   resolveOrigin?: (uuid: string) => Promise<any>,
 *   asyncOrigin?: boolean,
 *   truesight?: any
 * }} [options]
 * @returns {Promise<EffectsExplanation>}
 */
export async function explainEffects(doc, options = {}) {
  const legacyTransferral = options.legacyTransferral
    ?? (typeof CONFIG !== "undefined" ? CONFIG.ActiveEffect?.legacyTransferral : undefined)
    ?? false;
  const focusPath = typeof options.path === "string" && options.path.trim()
    ? options.path.trim()
    : null;

  const collected = collectApplicableEffects(doc, Boolean(legacyTransferral));

  /** @type {EffectAnomaly[]} */
  const anomalies = [];

  /** @type {Map<string, Array<{ entry: Omit<EffectChangeEntry, "orderIndex">, seq: number, isActive: boolean }>>} */
  const groupedByKey = new Map();
  let seqCounter = 0;

  for (const {effect, parentDoc, isTransferred} of collected) {
    const effectId = String(effect.id ?? effect._id ?? "");
    const effectUuid = String(effect.uuid ?? effectId);
    const effectName = String(effect.name ?? effect.label ?? effectId);
    const parentUuid = String(parentDoc?.uuid ?? doc?.uuid ?? "");
    const parentName = String(parentDoc?.name ?? doc?.name ?? "");

    const disabled = Boolean(effect.disabled);
    const isSuppressed = Boolean(effect.isSuppressed ?? effect.system?.isSuppressed ?? false);
    const active = (typeof effect.active === "boolean" ? effect.active : true) && !disabled && !isSuppressed;

    const originUuid = typeof effect.origin === "string" && effect.origin.trim()
      ? effect.origin.trim()
      : null;
    const {originName, originStatus} = await resolveOriginDocument(originUuid, options);
    const canonicalIdentity = lookupTruesightIdentity(originUuid, options.truesight);

    if (originStatus === "orphaned") {
      anomalies.push({
        type: "orphanedOrigin",
        severity: "warning",
        effectId,
        effectUuid,
        effectName,
        detail: `Origin UUID could not be resolved: ${originUuid}`
      });
    }

    if (disabled || isSuppressed) {
      const dormantReason = disabled && isSuppressed
        ? "disabled and suppressed"
        : (disabled ? "disabled" : "suppressed");
      anomalies.push({
        type: "dormant",
        severity: "warning",
        effectId,
        effectUuid,
        effectName,
        detail: `Effect is dormant (${dormantReason})`
      });
    }

    const duration = readEffectDuration(effect, options.worldTime);
    if (duration.type !== "none" && duration.remaining !== null && duration.remaining <= 0) {
      anomalies.push({
        type: "expired",
        severity: "warning",
        effectId,
        effectUuid,
        effectName,
        detail: `Effect duration (${duration.type}) has expired (remaining: ${duration.remaining})`
      });
    }

    for (const change of effect.changes ?? []) {
      if (!change || typeof change.key !== "string" || !change.key) continue;
      const key = change.key;
      const mode = Number(change.mode ?? ACTIVE_EFFECT_MODES.CUSTOM);
      const priority = change.priority !== undefined && change.priority !== null && Number.isFinite(Number(change.priority))
        ? Number(change.priority)
        : mode * 10;

      /** @type {EffectEntryStatus} */
      let status = "applied";
      /** @type {string | null} */
      let statusReason = null;

      if (disabled) {
        status = "disabled";
        statusReason = "disabled";
      } else if (!active) {
        status = "suppressed";
        statusReason = "suppressed";
      } else if (mode === ACTIVE_EFFECT_MODES.CUSTOM) {
        status = "customRuntime";
        statusReason = "customRuntime";
      }

      if (!groupedByKey.has(key)) groupedByKey.set(key, []);
      groupedByKey.get(key)?.push({
        seq: seqCounter++,
        isActive: active,
        entry: {
          effectId,
          effectUuid,
          effectName,
          parentUuid,
          parentName,
          isTransferred,
          originUuid,
          originName,
          originStatus,
          canonicalIdentity,
          mode,
          modeLabel: getEffectModeLabel(mode),
          value: change.value,
          priority,
          status,
          statusReason
        }
      });
    }
  }

  if (focusPath && !groupedByKey.has(focusPath)) {
    groupedByKey.set(focusPath, []);
  }

  const sortedKeys = Array.from(groupedByKey.keys()).sort((a, b) => {
    if (focusPath && a === focusPath && b !== focusPath) return -1;
    if (focusPath && b === focusPath && a !== focusPath) return 1;
    return a.localeCompare(b);
  });

  /** @type {EffectKeyProvenance[]} */
  const keys = [];

  for (const key of sortedKeys) {
    const rawList = groupedByKey.get(key) ?? [];
    rawList.sort((a, b) => (a.entry.priority - b.entry.priority) || (a.seq - b.seq));

    /** @type {EffectChangeEntry[]} */
    const entries = rawList.map((item, idx) => ({
      ...item.entry,
      orderIndex: idx
    }));

    const activeOverrides = entries.filter(entry =>
      (entry.status === "applied" || entry.status === "overridden")
      && entry.mode === ACTIVE_EFFECT_MODES.OVERRIDE
      && entry.value !== undefined
    );

    if (activeOverrides.length > 0) {
      const winner = activeOverrides[activeOverrides.length - 1];
      const winnerIndex = entries.indexOf(winner);
      for (let i = 0; i < winnerIndex; i++) {
        const entry = entries[i];
        if (entry.status === "applied") {
          entry.status = "overridden";
          entry.statusReason = `overriddenBy:${winner.effectId}`;
        }
      }
    }

    if (activeOverrides.length >= 2) {
      const winner = activeOverrides[activeOverrides.length - 1];
      const contenders = activeOverrides.map(entry => `${entry.effectName || entry.effectId} (p${entry.priority})`).join(", ");
      anomalies.push({
        type: "overrideConflict",
        severity: "warning",
        effectId: winner.effectId,
        effectUuid: winner.effectUuid,
        effectName: winner.effectName,
        key,
        detail: `${activeOverrides.length} active OVERRIDE changes on ${key}: ${contenders}`
      });
    }

    const sourceValue = doc?._source ? getProperty(doc._source, key) : undefined;
    const finalValue = getProperty(doc, key);
    const hasOverride = Boolean(doc?.overrides && hasProperty(doc.overrides, key));
    const overrideValue = hasOverride ? getProperty(doc.overrides, key) : undefined;

    keys.push({
      key,
      sourceValue,
      finalValue,
      overrideValue,
      hasOverride,
      entries
    });
  }

  return {
    kind: "effects",
    uuid: String(doc?.uuid ?? doc?.id ?? ""),
    documentName: String(doc?.documentName ?? doc?.constructor?.documentName ?? "Document"),
    name: String(doc?.name ?? doc?.id ?? ""),
    focusPath,
    keys,
    anomalies
  };
}
