// @ts-check

/**
 * Pure recursive Roll term decomposer for Foundry VTT V13 ChatMessages.
 * Preserves nested Roll trees (ParentheticalTerm, PoolTerm, FunctionTerm,
 * and dynamic DiceTerm#_number/_faces Rolls), per-die status flags, flavor,
 * Roll#options, and ChatMessage#flags namespaces without system-specific logic.
 */

/** @typedef {import('../../types/api.d.ts').RollDieResult} RollDieResult */
/** @typedef {import('../../types/api.d.ts').RollExplanation} RollExplanation */
/** @typedef {import('../../types/api.d.ts').RollNode} RollNode */

const MAX_DEFAULT_DEPTH = 16;

/**
 * Shallow-clone serializable fields of roll.options safely.
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
function sanitizeOptions(raw) {
  if (!raw || typeof raw !== "object") return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || typeof value === "function" || typeof value === "symbol") continue;
    try {
      out[key] = JSON.parse(JSON.stringify(value));
    } catch {
      out[key] = String(value);
    }
  }
  return out;
}

/**
 * Check whether a value represents a Roll-like object.
 * @param {unknown} value
 * @returns {boolean}
 */
function isRollLike(value) {
  if (!value || typeof value !== "object") return false;
  const candidate = /** @type {any} */ (value);
  return Array.isArray(candidate.terms) || typeof candidate.formula === "string";
}

/**
 * Read numeric value from a term field that may be a number or evaluated Roll.
 * @param {unknown} value
 * @returns {number | undefined}
 */
function resolveNumericOrRollTotal(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value && typeof value === "object") {
    const total = /** @type {any} */ (value).total;
    if (typeof total === "number" && Number.isFinite(total)) return total;
  }
  return undefined;
}

/**
 * Normalize a single die or pool result label cleanly without raw HTML entities.
 * @param {any} result
 * @param {any} term
 * @param {string} denomination
 * @returns {string}
 */
function resolveResultLabel(result, term, denomination) {
  if (typeof term?.getResultLabel === "function") {
    try {
      const label = String(term.getResultLabel(result));
      return label === "&nbsp;" ? "0" : label;
    } catch {
      // Fall back to neutral label formatting below.
    }
  }
  const value = result?.result ?? result?.value;
  if (denomination === "c" || term?.constructor?.name === "Coin") {
    return value === 1 ? "H" : (value === 0 ? "T" : String(value ?? ""));
  }
  if (denomination === "f" || term?.constructor?.name === "FateDie") {
    if (value === 1) return "+";
    if (value === -1) return "-";
    if (value === 0) return "0";
  }
  return String(value ?? "");
}

/**
 * Normalize a single DiceTerm/PoolTerm result entry.
 * @param {any} raw
 * @param {number} index
 * @param {any} term
 * @param {string} [denomination]
 * @returns {RollDieResult}
 */
function normalizeDieResult(raw, index, term, denomination = "") {
  const value = Number(raw?.result ?? raw?.value ?? 0);
  const active = raw?.active !== undefined ? Boolean(raw.active) : !Boolean(raw?.discarded || raw?.rerolled);
  /** @type {RollDieResult} */
  const normalized = {
    index,
    value: Number.isFinite(value) ? value : 0,
    label: resolveResultLabel(raw, term, denomination),
    active,
    discarded: Boolean(raw?.discarded),
    rerolled: Boolean(raw?.rerolled),
    exploded: Boolean(raw?.exploded),
    success: Boolean(raw?.success),
    failure: Boolean(raw?.failure)
  };
  if (typeof raw?.count === "number" && Number.isFinite(raw.count)) {
    normalized.count = raw.count;
  }
  return normalized;
}

/**
 * Compute fallback total for a DiceTerm from its active results.
 * @param {any[]} results
 * @returns {number | null}
 */
function computeResultsTotal(results) {
  if (!Array.isArray(results) || !results.length) return null;
  let sum = 0;
  for (const r of results) {
    if (r?.active === false) continue;
    const contribution = typeof r?.count === "number" ? r.count : Number(r?.result ?? r?.value ?? 0);
    if (Number.isFinite(contribution)) sum += contribution;
  }
  return sum;
}

/**
 * Identify the normalized kind of a Foundry RollTerm (supporting live instances and plain stubs).
 * @param {any} term
 * @returns {RollNode["kind"]}
 */
function classifyTerm(term) {
  const name = term?.class ?? term?.constructor?.name ?? "";
  if (name === "PoolTerm" || (Array.isArray(term?.rolls) && Array.isArray(term?.results) && !term?.fn)) {
    return "pool";
  }
  if (name === "FunctionTerm" || (typeof term?.fn === "string" && (Array.isArray(term?.rolls) || Array.isArray(term?.terms)))) {
    return "function";
  }
  if (name === "ParentheticalTerm" || (term?.roll && typeof term.roll === "object" && !Array.isArray(term?.rolls))) {
    return "parenthetical";
  }
  if (
    ["DiceTerm", "Die", "Coin", "FateDie"].includes(name)
    || Array.isArray(term?.results)
    || term?._number !== undefined
    || term?._faces !== undefined
    || typeof term?.faces === "number"
  ) {
    return "dice";
  }
  if (name === "NumericTerm" || typeof term?.number === "number") {
    return "numeric";
  }
  if (name === "OperatorTerm" || typeof term?.operator === "string") {
    return "operator";
  }
  return "string";
}

/**
 * Decompose a single RollTerm into a RollNode.
 * @param {any} term
 * @param {{ messageId: string, flagScopes: string[], depth: number, maxDepth: number }} ctx
 * @returns {RollNode}
 */
function decomposeTerm(term, ctx) {
  if (!term || typeof term !== "object") {
    return {
      kind: "string",
      expression: String(term ?? ""),
      formula: String(term ?? ""),
      flavor: null,
      total: null
    };
  }

  const kind = classifyTerm(term);
  const flavor = term.flavor ?? term.options?.flavor ?? null;
  const total = typeof term.total === "number" && Number.isFinite(term.total) ? term.total : null;

  switch (kind) {
    case "pool": {
      const modifiers = Array.isArray(term.modifiers) ? term.modifiers.map(String) : [];
      const expression = typeof term.expression === "string"
        ? term.expression
        : `{${Array.isArray(term.terms) ? term.terms.join(",") : ""}}${modifiers.join("")}`;
      /** @type {any[]} */
      const poolRolls = Array.isArray(term.rolls) ? term.rolls : [];
      const rolls = ctx.depth < ctx.maxDepth
        ? poolRolls.map((sub, idx) =>
          decomposeRoll(sub, {
            messageId: ctx.messageId,
            rollIndex: idx,
            rollCount: poolRolls.length,
            flagScopes: [],
            depth: ctx.depth + 1,
            maxDepth: ctx.maxDepth
          }))
        : [];
      /** @type {any[]} */
      const rawResults = Array.isArray(term.results) ? term.results : [];
      const results = rawResults.map((r, i) => normalizeDieResult(r, i, term));
      return {
        kind: "pool",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total,
        modifiers,
        results,
        rolls
      };
    }

    case "parenthetical": {
      const inner = term.roll ?? null;
      const expression = typeof term.expression === "string"
        ? term.expression
        : `(${term.term ?? inner?.formula ?? ""})`;
      const decomposedInner = inner && ctx.depth < ctx.maxDepth
        ? decomposeRoll(inner, {
          messageId: ctx.messageId,
          rollIndex: 0,
          rollCount: 1,
          flagScopes: [],
          depth: ctx.depth + 1,
          maxDepth: ctx.maxDepth
        })
        : undefined;
      return {
        kind: "parenthetical",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total: total ?? decomposedInner?.total ?? null,
        roll: decomposedInner
      };
    }

    case "function": {
      const fn = String(term.fn ?? "");
      const expression = typeof term.expression === "string"
        ? term.expression
        : `${fn}(${Array.isArray(term.terms) ? term.terms.join(",") : ""})`;
      /** @type {any[]} */
      const fnRolls = Array.isArray(term.rolls) ? term.rolls : [];
      const rolls = ctx.depth < ctx.maxDepth
        ? fnRolls.map((sub, idx) =>
          decomposeRoll(sub, {
            messageId: ctx.messageId,
            rollIndex: idx,
            rollCount: fnRolls.length,
            flagScopes: [],
            depth: ctx.depth + 1,
            maxDepth: ctx.maxDepth
          }))
        : [];
      const resultTotal = total ?? (typeof term.result === "number" && Number.isFinite(term.result) ? term.result : null);
      return {
        kind: "function",
        fn,
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total: resultTotal,
        rolls
      };
    }

    case "dice": {
      const rawName = term.class ?? term.constructor?.name ?? "";
      const denomination = String(
        term.denomination
        ?? term.constructor?.DENOMINATION
        ?? (rawName === "Coin" ? "c" : (rawName === "FateDie" ? "f" : "d"))
      );
      const numberSource = term._number !== undefined ? term._number : term.number;
      const facesSource = term._faces !== undefined ? term._faces : term.faces;
      const number = resolveNumericOrRollTotal(term.number ?? term._number);
      const faces = resolveNumericOrRollTotal(term.faces ?? term._faces);
      const modifiers = Array.isArray(term.modifiers) ? term.modifiers.map(String) : [];
      const method = typeof term.method === "string" ? term.method : undefined;

      /** @type {RollExplanation[]} */
      const subRolls = [];
      if (ctx.depth < ctx.maxDepth) {
        if (isRollLike(numberSource)) {
          subRolls.push(decomposeRoll(numberSource, {
            messageId: ctx.messageId,
            rollIndex: 0,
            rollCount: 1,
            flagScopes: [],
            depth: ctx.depth + 1,
            maxDepth: ctx.maxDepth
          }));
        }
        if (isRollLike(facesSource)) {
          subRolls.push(decomposeRoll(facesSource, {
            messageId: ctx.messageId,
            rollIndex: subRolls.length,
            rollCount: subRolls.length + 1,
            flagScopes: [],
            depth: ctx.depth + 1,
            maxDepth: ctx.maxDepth
          }));
        }
      }

      /** @type {any[]} */
      const rawResults = Array.isArray(term.results) ? term.results : [];
      const results = rawResults.map((r, i) => normalizeDieResult(r, i, term, denomination));
      const fallbackExpr = `${number ?? "?"}${denomination === "c" || denomination === "f" ? `d${denomination}` : `${denomination}${faces ?? "?"}`}${modifiers.join("")}`;
      const expression = typeof term.expression === "string" ? term.expression : fallbackExpr;

      /** @type {RollNode} */
      const node = {
        kind: "dice",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total: total ?? computeResultsTotal(term.results),
        denomination,
        modifiers,
        results,
        subRolls
      };
      if (number !== undefined) node.number = number;
      if (faces !== undefined) node.faces = faces;
      if (method) node.method = method;
      return node;
    }

    case "numeric": {
      const num = Number(term.number);
      const expression = typeof term.expression === "string" ? term.expression : String(term.number ?? "");
      return {
        kind: "numeric",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total: total ?? (Number.isFinite(num) ? num : null),
        number: Number.isFinite(num) ? num : 0
      };
    }

    case "operator": {
      const expression = typeof term.expression === "string" ? term.expression : String(term.operator ?? "");
      return {
        kind: "operator",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total: null
      };
    }

    default: {
      const expression = typeof term.expression === "string" ? term.expression : String(term.term ?? "");
      return {
        kind: "string",
        expression,
        formula: typeof term.formula === "string" ? term.formula : expression,
        flavor,
        total
      };
    }
  }
}

/**
 * Recursively decompose a Roll-like instance into a RollExplanation.
 * @param {any} roll
 * @param {{ messageId: string, rollIndex: number, rollCount: number, flagScopes: string[], depth: number, maxDepth: number }} ctx
 * @returns {RollExplanation}
 */
function decomposeRoll(roll, ctx) {
  if (!roll || typeof roll !== "object") {
    return {
      kind: "roll",
      messageId: ctx.messageId,
      rollIndex: ctx.rollIndex,
      rollCount: ctx.rollCount,
      formula: "",
      total: null,
      isDeterministic: true,
      rollOptions: {},
      flagScopes: ctx.flagScopes,
      nodes: []
    };
  }

  /** @type {any[]} */
  const terms = Array.isArray(roll.terms) ? roll.terms : [];
  const nodes = terms.map(term => decomposeTerm(term, ctx));
  const deterministic = typeof roll.isDeterministic === "boolean"
    ? roll.isDeterministic
    : nodes.every(node => node.kind !== "dice" && node.kind !== "pool");

  return {
    kind: "roll",
    messageId: ctx.messageId,
    rollIndex: ctx.rollIndex,
    rollCount: ctx.rollCount,
    formula: String(roll.formula ?? roll._formula ?? ""),
    total: typeof roll.total === "number" && Number.isFinite(roll.total) ? roll.total : null,
    isDeterministic: deterministic,
    rollOptions: sanitizeOptions(roll.options),
    flagScopes: ctx.flagScopes,
    nodes
  };
}

/**
 * Explain the Roll decomposition of a ChatMessage at the given roll index.
 * @param {any} message
 * @param {number} [rollIndex=0]
 * @param {{ maxDepth?: number }} [options]
 * @returns {RollExplanation}
 */
export function explainRoll(message, rollIndex = 0, options = {}) {
  const messageId = String(message?.id ?? message?._id ?? "");
  const rolls = Array.isArray(message?.rolls) ? message.rolls : [];
  const rollCount = rolls.length;
  const index = Number.isInteger(rollIndex) && rollIndex >= 0 ? rollIndex : 0;
  const flagScopes = message?.flags && typeof message.flags === "object"
    ? Object.keys(message.flags)
    : [];
  const maxDepth = typeof options.maxDepth === "number" && options.maxDepth > 0
    ? options.maxDepth
    : MAX_DEFAULT_DEPTH;

  const targetRoll = rolls[index] ?? null;
  return decomposeRoll(targetRoll, {
    messageId,
    rollIndex: index,
    rollCount,
    flagScopes,
    depth: 0,
    maxDepth
  });
}
