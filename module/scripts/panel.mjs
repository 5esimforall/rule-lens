// @ts-check

/**
 * Rule Lens ApplicationV2 UI panel.
 * Builds native DOM directly in _renderHTML / _replaceHTML without Handlebars,
 * using private data-rule-lens-* attributes for event delegation, debounced
 * live updates while open, snapshot export, and guarded peer-module jumps.
 */

import {hasPermission, isTokenConcealed} from "./access.mjs";
import {
  ALL_USERS_SENTINEL,
  MODULE_ID,
  TABS
} from "./constants.mjs";
import {buildSnapshot, explainTarget, normalizeTarget} from "./explain.mjs";

/** @typedef {import('../../types/api.d.ts').DeniedExplanation} DeniedExplanation */
/** @typedef {import('../../types/api.d.ts').EffectsExplanation} EffectsExplanation */
/** @typedef {import('../../types/api.d.ts').RollExplanation} RollExplanation */
/** @typedef {import('../../types/api.d.ts').RollNode} RollNode */
/** @typedef {import('../../types/api.d.ts').RuleExplanation} RuleExplanation */
/** @typedef {import('../../types/api.d.ts').RuleTargetRef} RuleTargetRef */
/** @typedef {import('../../types/api.d.ts').VisibilityExplanation} VisibilityExplanation */

/** @type {RuleLensApp | null} */
let singletonApp = null;

/**
 * Localize a key via Foundry i18n with safe fallback.
 * @param {string} key
 * @param {Record<string, unknown>} [data]
 * @returns {string}
 */
function t(key, data) {
  const i18n = typeof game !== "undefined" ? game.i18n : undefined;
  if (!i18n) return key;
  if (data && typeof i18n.format === "function") {
    /** @type {Record<string, string>} */
    const formattedData = {};
    for (const [k, v] of Object.entries(data)) {
      formattedData[k] = String(v ?? "");
    }
    return i18n.format(key, formattedData);
  }
  return typeof i18n.localize === "function" ? i18n.localize(key) : key;
}

/**
 * Create a DOM element with optional class name and textContent.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string | null} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = String(text);
  return node;
}

/**
 * Create a FontAwesome icon element.
 * @param {string} className
 * @returns {HTMLElement}
 */
function icon(className) {
  const i = document.createElement("i");
  i.className = className;
  i.setAttribute("aria-hidden", "true");
  return i;
}

/**
 * Create a module-private action button (never sets data-action).
 * @param {{
 *   action: string,
 *   label?: string,
 *   iconClass?: string,
 *   className?: string,
 *   title?: string,
 *   pressed?: boolean | null,
 *   attrs?: Record<string, string>
 * }} opts
 * @returns {HTMLButtonElement}
 */
function actionButton({
  action,
  label = "",
  iconClass = "",
  className = "rl-btn",
  title = "",
  pressed = null,
  attrs = {}
}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.dataset.ruleLensAction = action;
  if (title) {
    btn.title = title;
    btn.setAttribute("aria-label", title);
  }
  if (pressed !== null) {
    btn.setAttribute("aria-pressed", String(pressed));
  }
  for (const [k, v] of Object.entries(attrs)) {
    btn.setAttribute(k, v);
  }
  if (iconClass) btn.append(icon(iconClass));
  if (label) btn.append(el("span", "", label));
  return btn;
}

/**
 * Format an arbitrary value concisely for display without throwing on cycles.
 * @param {unknown} value
 * @returns {string}
 */
function formatValue(value) {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Read an active peer module's API safely at operation time.
 * @param {string} id
 * @param {Record<string, any>} [peersOverride]
 * @returns {any}
 */
function getPeerApi(id, peersOverride) {
  if (peersOverride && Object.hasOwn(peersOverride, id)) {
    const p = peersOverride[id];
    return p?.active === false ? null : (p?.api ?? p ?? null);
  }
  const peer = /** @type {{ active?: boolean, api?: Record<string, any> } | undefined} */ (
    typeof game !== "undefined" ? game.modules?.get?.(id) : undefined
  );
  return peer?.active && peer.api ? peer.api : null;
}

/**
 * Pick a default target from the currently controlled canvas token (access-safe).
 * @returns {RuleTargetRef | null}
 */
export function resolveDefaultTarget() {
  const controlled = typeof canvas !== "undefined" ? canvas?.tokens?.controlled : undefined;
  const token = Array.isArray(controlled) ? controlled[0] : null;
  if (!token) return null;
  const tokenDoc = token.document ?? token;
  const viewer = typeof game !== "undefined" ? game.user : undefined;
  if (isTokenConcealed(tokenDoc, viewer)) return null;
  if (tokenDoc.actor && hasPermission(tokenDoc.actor, viewer, "OBSERVER")) {
    return {type: "effects", uuid: String(tokenDoc.actor.uuid ?? tokenDoc.uuid)};
  }
  if (tokenDoc.uuid) {
    return {type: "visibility", uuid: String(tokenDoc.uuid)};
  }
  return null;
}

const BaseApplicationV2 = /** @type {typeof foundry.applications.api.ApplicationV2} */ (
  globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {}
);

/**
 * Read-only provenance inspection window for Rule Lens.
 */
export class RuleLensApp extends BaseApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "rule-lens-panel",
    tag: "div",
    classes: ["rule-lens-app"],
    window: {
      title: "RULELENS.Title",
      icon: "fa-solid fa-magnifying-glass-chart",
      resizable: true,
      minimizable: true,
      contentClasses: ["rule-lens-content"]
    },
    position: {width: 780, height: 640}
  };

  /** @type {any} */
  #target = null;
  /** @type {RuleExplanation | null} */
  #explanation = null;
  /** @type {"effects" | "roll" | "visibility"} */
  #activeTab = "effects";
  /** @type {Record<"effects" | "roll" | "visibility", any>} */
  #tabTargets = {effects: null, roll: null, visibility: null};
  /** @type {boolean} */
  #syncSelection = false;
  /** @type {"all" | "anomalies"} */
  #effectFilterMode = "all";
  /** @type {string} */
  #effectKeyQuery = "";
  /** @type {string | null} */
  #visibilityUserId = null;
  /** @type {any} */
  #env = {};
  /** @type {ReturnType<typeof setTimeout> | null} */
  #refreshTimer = null;
  /** @type {HTMLElement | null} */
  #shell = null;
  /** @type {string | null} */
  #renderedViewKey = null;

  /**
   * @param {{
   *   target?: RuleTargetRef | null,
   *   explanation?: RuleExplanation | null,
   *   syncSelection?: boolean,
   *   env?: Record<string, any>
   * } & foundry.applications.api.ApplicationV2.DefaultOptions & Record<string, any>} [options]
   */
  constructor(options = {}) {
    super(options);
    this.#env = options.env ?? {};
    this.#syncSelection = Boolean(options.syncSelection);
    if (options.target) {
      const normalized = normalizeTarget(options.target);
      this.#target = normalized ?? options.target;
      if (normalized) {
        this.#activeTab = normalized.type;
        this.#tabTargets[normalized.type] = normalized;
        if (normalized.type === "effects" && normalized.path) {
          this.#effectKeyQuery = normalized.path;
        }
        if (normalized.type === "visibility") {
          this.#visibilityUserId = normalized.userId ?? null;
        }
      }
    }
    if (options.explanation) {
      this.#explanation = options.explanation;
      if (options.explanation.kind !== "denied") {
        this.#activeTab = options.explanation.kind;
      }
    }
  }

  /** @returns {boolean} */
  get syncSelection() {
    return this.#syncSelection;
  }

  /** @returns {any} */
  get currentTarget() {
    return this.#target;
  }

  /** @returns {RuleExplanation | null} */
  get currentExplanation() {
    return this.#explanation;
  }

  /**
   * Inspect a new target, evaluate access & explanation, and update the panel.
   * @param {RuleTargetRef | unknown} rawTarget
   * @returns {Promise<RuleExplanation>}
   */
  async inspect(rawTarget) {
    const normalized = normalizeTarget(rawTarget);
    this.#target = normalized ?? (rawTarget ?? null);
    if (normalized) {
      this.#activeTab = normalized.type;
      this.#tabTargets[normalized.type] = normalized;
      if (normalized.type === "effects") {
        this.#effectKeyQuery = normalized.path ?? "";
      } else if (normalized.type === "visibility") {
        this.#visibilityUserId = normalized.userId ?? null;
      }
    }
    const explanation = await explainTarget(this.#target, this.#env);
    this.#explanation = explanation;
    await this.render({force: true});
    return explanation;
  }

  /**
   * Re-evaluate the current target and refresh the rendered DOM.
   * @returns {Promise<void>}
   */
  async refresh() {
    if (!this.#target) {
      if (this.rendered) await this.render({force: true});
      return;
    }
    this.#explanation = await explainTarget(this.#target, this.#env);
    if (this.rendered) {
      await this.render({force: true});
    }
  }

  /**
   * Schedule a debounced refresh if the panel is open and the change affects the active target.
   * @param {{ type?: string, uuid?: string, actorUuid?: string, tokenUuid?: string, messageId?: string }} [hint]
   */
  scheduleRefresh(hint = {}) {
    if (!this.rendered || !this.#target) return;
    if (!this.#matchesHint(hint)) return;
    if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = null;
      if (this.rendered) void this.refresh();
    }, 50);
  }

  /**
   * Handle canvas token selection changes when syncSelection is enabled.
   * @param {any} token
   * @param {boolean} controlled
   */
  onTokenControlChange(token, controlled) {
    if (!this.rendered || !this.#syncSelection || !controlled || !token) return;
    const tokenDoc = token.document ?? token;
    const isGM = Boolean((this.#env?.viewer ?? (typeof game !== "undefined" ? game.user : undefined))?.isGM);
    if (!isGM && (tokenDoc.hidden || tokenDoc.isSecret)) return;
    /** @type {RuleTargetRef | null} */
    let nextTarget = null;
    if (this.#activeTab === "effects" && tokenDoc.actor?.uuid) {
      nextTarget = {type: "effects", uuid: String(tokenDoc.actor.uuid)};
    } else if (tokenDoc.uuid) {
      nextTarget = {
        type: "visibility",
        uuid: String(tokenDoc.uuid),
        userId: isGM ? this.#visibilityUserId : null
      };
    }
    if (nextTarget) void this.inspect(nextTarget);
  }

  /**
   * @param {{ type?: string, uuid?: string, actorUuid?: string, tokenUuid?: string, messageId?: string }} hint
   * @returns {boolean}
   */
  #matchesHint(hint) {
    if (!this.#target) return false;
    if (hint.type === "sightRefresh") {
      return this.#target.type === "visibility";
    }
    if (this.#target.type === "roll") {
      return Boolean(hint.messageId && hint.messageId === this.#target.messageId);
    }
    const targetUuid = this.#target.uuid;
    if (!targetUuid) return false;
    return [hint.uuid, hint.actorUuid, hint.tokenUuid].some(candidate => candidate && candidate === targetUuid);
  }

  /**
   * @override
   * @param {foundry.applications.api.ApplicationV2.RenderContext} _context
   * @param {object} _options
   * @returns {Promise<HTMLElement>}
   */
  async _renderHTML(_context, _options) {
    const shell = this.#buildShell();
    this.#shell = shell;
    return shell;
  }

  /**
   * Stable key for the currently displayed tab & target so same-view re-renders preserve scroll.
   * @returns {string}
   */
  #viewKey() {
    const target = this.#target;
    if (!target) return `${this.#activeTab}:none`;
    if (target.type === "roll") {
      return `${this.#activeTab}:roll:${target.messageId ?? ""}:${target.rollIndex ?? 0}`;
    }
    if (target.type === "visibility") {
      return `${this.#activeTab}:visibility:${target.uuid ?? ""}:${target.userId ?? ""}`;
    }
    return `${this.#activeTab}:${target.type ?? "unknown"}:${target.uuid ?? ""}`;
  }

  /**
   * Replace the rendered shell inside `content`, preserving `.rl-body` scroll when staying on the same view.
   * @param {HTMLElement} content
   * @param {HTMLElement} nextShell
   * @param {{ preserveScroll?: boolean }} [options]
   */
  #replaceShell(content, nextShell, {preserveScroll = false} = {}) {
    const nextViewKey = this.#viewKey();
    const shouldPreserve = preserveScroll || (this.#renderedViewKey !== null && this.#renderedViewKey === nextViewKey);
    const prevBodyScroll = shouldPreserve
      ? (/** @type {HTMLElement | null} */ (content.querySelector(".rl-body"))?.scrollTop ?? 0)
      : 0;
    content.replaceChildren(nextShell);
    const nextBody = /** @type {HTMLElement | null} */ (nextShell.querySelector(".rl-body"));
    if (nextBody) nextBody.scrollTop = prevBodyScroll;
    this.#renderedViewKey = nextViewKey;
  }

  /**
   * @override
   * @param {unknown} result
   * @param {HTMLElement} content
   * @param {object} _options
   */
  _replaceHTML(result, content, _options) {
    this.#replaceShell(content, /** @type {HTMLElement} */ (result));
  }

  /**
   * @override
   * @param {foundry.applications.api.ApplicationV2.RenderContext} context
   * @param {object} options
   */
  async _onRender(context, options) {
    await super._onRender(context, options);
    if (this.#target && !this.#explanation) {
      this.#explanation = await explainTarget(this.#target, this.#env);
      const shell = this.#buildShell();
      this.#shell = shell;
      const content = /** @type {HTMLElement | null} */ (this.element?.querySelector(".window-content") ?? this.element);
      if (content) this.#replaceShell(content, shell);
    }
  }

  /**
   * @override
   * @param {object} options
   */
  _onClose(options) {
    super._onClose(options);
    if (this.#refreshTimer) {
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = null;
    }
    this.#shell = null;
    this.#renderedViewKey = null;
  }

  /**
   * Build the complete interactive DOM shell for the current panel state.
   * @returns {HTMLElement}
   */
  #buildShell() {
    const shell = el("div", "rl-shell");
    shell.append(this.#buildHeader(), this.#buildBody());
    this.#wireShellEvents(shell);
    return shell;
  }

  /**
   * Build top target summary, perspective tabs, and toolbar controls.
   * @returns {HTMLElement}
   */
  #buildHeader() {
    const header = el("header", "rl-header");

    const topRow = el("div", "rl-header__top");
    const summary = el("div", "rl-summary");
    summary.append(el("span", "rl-badge rl-badge--kind", this.#summaryKindLabel()));
    const titleGroup = el("div", "rl-summary__titles");
    titleGroup.append(el("h2", "rl-summary__name", this.#summaryTitle()));
    const sub = this.#summarySubtitle();
    if (sub) titleGroup.append(el("span", "rl-summary__sub", sub));
    summary.append(titleGroup);

    const actions = el("div", "rl-toolbar");
    const syncBtn = actionButton({
      action: "toggle-sync",
      label: t("RULELENS.Toolbar.Sync"),
      iconClass: "fa-solid fa-link",
      className: `rl-btn rl-btn--toggle${this.#syncSelection ? " is-active" : ""}`,
      title: t("RULELENS.Toolbar.Sync"),
      pressed: this.#syncSelection
    });
    const refreshBtn = actionButton({
      action: "refresh",
      iconClass: "fa-solid fa-arrows-rotate",
      className: "rl-btn rl-btn--icon",
      title: t("RULELENS.Toolbar.Refresh")
    });
    const exportBtn = actionButton({
      action: "export-snapshot",
      label: t("RULELENS.Toolbar.Export"),
      iconClass: "fa-solid fa-file-export",
      className: "rl-btn rl-btn--accent",
      title: t("RULELENS.Toolbar.Export")
    });
    exportBtn.disabled = !this.#explanation;
    actions.append(syncBtn, refreshBtn, exportBtn);

    topRow.append(summary, actions);

    const tabBar = el("div", "rl-tabs");
    tabBar.setAttribute("role", "tablist");
    tabBar.setAttribute("aria-label", t("RULELENS.Tab.Label"));

    for (const tab of TABS) {
      const selected = this.#activeTab === tab;
      const tabBtn = actionButton({
        action: "select-tab",
        label: t(`RULELENS.Tab.${tab}`),
        className: `rl-tab${selected ? " is-active" : ""}`
      });
      tabBtn.setAttribute("role", "tab");
      tabBtn.setAttribute("aria-selected", String(selected));
      tabBtn.tabIndex = selected ? 0 : -1;
      tabBtn.dataset.ruleLensTab = tab;
      tabBar.append(tabBtn);
    }

    header.append(topRow, tabBar);
    return header;
  }

  /** @returns {string} */
  #summaryKindLabel() {
    if (!this.#explanation) return t(`RULELENS.Tab.${this.#activeTab}`);
    if (this.#explanation.kind === "denied") return this.#explanation.access.toUpperCase();
    return t(`RULELENS.Tab.${this.#explanation.kind}`);
  }

  /** @returns {string} */
  #summaryTitle() {
    if (!this.#explanation) return t("RULELENS.Summary.NoTarget");
    if (this.#explanation.kind === "denied") return t("RULELENS.Summary.NoTarget");
    if (this.#explanation.kind === "roll") {
      return this.#explanation.formula || this.#explanation.messageId;
    }
    return this.#explanation.name || this.#explanation.uuid;
  }

  /** @returns {string} */
  #summarySubtitle() {
    if (!this.#explanation || this.#explanation.kind === "denied") return "";
    if (this.#explanation.kind === "roll") {
      return `#${this.#explanation.messageId}`;
    }
    return `${this.#explanation.documentName} · ${this.#explanation.uuid}`;
  }

  /**
   * Build main scrollable body for the active tab and explanation.
   * @returns {HTMLElement}
   */
  #buildBody() {
    const main = el("main", "rl-body");
    main.setAttribute("role", "tabpanel");

    if (!this.#explanation) {
      const empty = el("section", "rl-empty");
      empty.append(
        icon("fa-solid fa-magnifying-glass-chart"),
        el("h3", "", t("RULELENS.Empty.Title")),
        el("p", "", t("RULELENS.Empty.Hint"))
      );
      main.append(empty);
      return main;
    }

    if (this.#explanation.kind === "denied") {
      main.append(this.#buildDeniedView(this.#explanation));
      return main;
    }

    if (this.#explanation.kind !== this.#activeTab) {
      const tabKey = this.#activeTab === "effects"
        ? "RULELENS.Empty.TabEffects"
        : (this.#activeTab === "roll" ? "RULELENS.Empty.TabRoll" : "RULELENS.Empty.TabVisibility");
      const empty = el("section", "rl-empty");
      empty.append(icon("fa-regular fa-compass"), el("p", "", t(tabKey)));
      main.append(empty);
      return main;
    }

    if (this.#explanation.kind === "effects") {
      main.append(this.#buildEffectsView(this.#explanation));
    } else if (this.#explanation.kind === "roll") {
      main.append(this.#buildRollView(this.#explanation));
    } else if (this.#explanation.kind === "visibility") {
      main.append(this.#buildVisibilityView(this.#explanation));
    }
    return main;
  }

  /**
   * Build the denied access message block without leaking protected fields.
   * @param {DeniedExplanation} denied
   * @returns {HTMLElement}
   */
  #buildDeniedView(denied) {
    const box = el("section", "rl-denied");
    box.dataset.ruleLensAccess = denied.access;
    const msgKey = `RULELENS.AccessReason.${denied.reason}`;
    const text = t(msgKey);
    box.append(
      icon("fa-solid fa-shield-halved"),
      el("span", "rl-badge rl-badge--warn", denied.access),
      el("p", "rl-denied__reason", text === msgKey ? denied.reason : text)
    );
    return box;
  }

  /**
   * Build the ActiveEffect provenance view.
   * @param {EffectsExplanation} data
   * @returns {HTMLElement}
   */
  #buildEffectsView(data) {
    const wrap = el("div", "rl-effects");
    const eventTraceApi = getPeerApi("event-trace", this.#env.peers);
    const runtimeMonitorApi = getPeerApi("runtime-monitor", this.#env.peers);

    // Anomaly summary bar
    const anomalySection = el("section", "rl-card rl-anomalies");
    const anomalyHead = el("div", "rl-card__head");
    anomalyHead.append(el("h3", "", t("RULELENS.Effects.AnomaliesTitle")));
    if (eventTraceApi && typeof eventTraceApi.open === "function") {
      const traceBtn = actionButton({
        action: "open-event-trace-doc",
        label: t("RULELENS.Effects.TraceChanges"),
        iconClass: "fa-solid fa-clock-rotate-left",
        className: "rl-btn rl-btn--chip"
      });
      traceBtn.dataset.ruleLensUuid = data.uuid;
      anomalyHead.append(traceBtn);
    }
    anomalySection.append(anomalyHead);

    if (!data.anomalies.length) {
      anomalySection.append(el("p", "rl-muted", t("RULELENS.Effects.NoAnomalies")));
    } else {
      const chipRow = el("div", "rl-anomaly-list");
      for (const anomaly of data.anomalies) {
        const chip = actionButton({
          action: "jump-anomaly",
          label: `${t(`RULELENS.Anomaly.${anomaly.type}`)}: ${anomaly.effectName}${anomaly.key ? ` (${anomaly.key})` : ""}`,
          className: `rl-chip rl-chip--${anomaly.severity}`
        });
        if (anomaly.key) chip.dataset.ruleLensKey = anomaly.key;
        chip.dataset.ruleLensEffectId = anomaly.effectId;
        chip.title = anomaly.detail;
        chipRow.append(chip);
      }
      anomalySection.append(chipRow);
    }
    wrap.append(anomalySection);

    // Filter controls
    const filterBar = el("div", "rl-filter-bar");
    const seg = el("div", "rl-segmented");
    seg.setAttribute("role", "group");
    seg.setAttribute("aria-label", t("RULELENS.Effects.FilterLabel"));

    const allBtn = actionButton({
      action: "set-effect-filter",
      label: t("RULELENS.Effects.FilterAll"),
      className: `rl-seg-btn${this.#effectFilterMode === "all" ? " is-active" : ""}`,
      pressed: this.#effectFilterMode === "all"
    });
    allBtn.dataset.ruleLensFilter = "all";

    const anomBtn = actionButton({
      action: "set-effect-filter",
      label: t("RULELENS.Effects.FilterAnomalies"),
      className: `rl-seg-btn${this.#effectFilterMode === "anomalies" ? " is-active" : ""}`,
      pressed: this.#effectFilterMode === "anomalies"
    });
    anomBtn.dataset.ruleLensFilter = "anomalies";
    seg.append(allBtn, anomBtn);

    const searchWrap = el("div", "rl-search-wrap");
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "rl-input";
    searchInput.placeholder = t("RULELENS.Effects.KeyPlaceholder");
    searchInput.value = this.#effectKeyQuery;
    searchInput.dataset.ruleLensRole = "key-filter";
    searchInput.setAttribute("aria-label", t("RULELENS.Effects.KeyPlaceholder"));
    searchWrap.append(searchInput);

    if (this.#effectKeyQuery) {
      const clearBtn = actionButton({
        action: "clear-key-filter",
        iconClass: "fa-solid fa-xmark",
        className: "rl-btn rl-btn--icon",
        title: t("RULELENS.Effects.ClearFilter")
      });
      searchWrap.append(clearBtn);
    }

    filterBar.append(seg, searchWrap);
    wrap.append(filterBar);

    // Filter keys
    const query = this.#effectKeyQuery.trim().toLowerCase();
    const anomalyEffectIds = new Set(data.anomalies.map(a => a.effectId));
    const filteredKeys = data.keys.filter(keyItem => {
      if (query && !keyItem.key.toLowerCase().includes(query)) return false;
      if (this.#effectFilterMode === "anomalies") {
        const keyHasAnomaly = data.anomalies.some(a => a.key === keyItem.key)
          || keyItem.entries.some(e => anomalyEffectIds.has(e.effectId));
        return keyHasAnomaly;
      }
      return true;
    });

    if (!filteredKeys.length) {
      wrap.append(el("p", "rl-muted rl-empty-inline", t("RULELENS.Effects.NoKeys")));
      return wrap;
    }

    const keysContainer = el("div", "rl-key-list");
    for (const keyItem of filteredKeys) {
      const card = el("section", "rl-card rl-key-card");
      card.dataset.ruleLensKeyCard = keyItem.key;

      const cardHead = el("div", "rl-key-card__head");
      cardHead.append(el("code", "rl-key-name", keyItem.key));

      const valuesRow = el("div", "rl-key-values");
      valuesRow.append(this.#valuePill(t("RULELENS.Effects.SourceValue"), formatValue(keyItem.sourceValue)));
      if (keyItem.hasOverride) {
        valuesRow.append(this.#valuePill(t("RULELENS.Effects.OverrideValue"), formatValue(keyItem.overrideValue)));
      }
      valuesRow.append(this.#valuePill(t("RULELENS.Effects.FinalValue"), formatValue(keyItem.finalValue)));
      if (keyItem.hasOverride && formatValue(keyItem.overrideValue) !== formatValue(keyItem.finalValue)) {
        valuesRow.append(el("span", "rl-badge rl-badge--info", t("RULELENS.Effects.DerivedNote")));
      }
      cardHead.append(valuesRow);
      card.append(cardHead);

      const table = el("div", "rl-entry-list");
      const visibleEntries = this.#effectFilterMode === "anomalies"
        ? keyItem.entries.filter(e =>
          anomalyEffectIds.has(e.effectId)
          || data.anomalies.some(a => a.key === keyItem.key && a.effectId === e.effectId)
        )
        : keyItem.entries;

      for (const entry of visibleEntries) {
        const row = el("div", `rl-entry rl-entry--${entry.status}`);
        row.dataset.ruleLensEffectId = entry.effectId;

        const mainInfo = el("div", "rl-entry__main");
        mainInfo.append(
          el("span", `rl-badge rl-badge--status rl-status--${entry.status}`, t(`RULELENS.EffectStatus.${entry.status}`)),
          el("span", "rl-badge rl-badge--mode", `${t(`RULELENS.Mode.${entry.modeLabel}`)} (${entry.modeLabel})`),
          el("code", "rl-entry__val", formatValue(entry.value)),
          el("span", "rl-muted", t("RULELENS.Effects.Priority", {priority: entry.priority}))
        );

        const metaInfo = el("div", "rl-entry__meta");
        metaInfo.append(el("strong", "rl-entry__name", entry.effectName));
        if (entry.isTransferred) {
          metaInfo.append(el("span", "rl-badge rl-badge--subtle", `${t("RULELENS.Effects.Transferred")}: ${entry.parentName}`));
        }
        if (entry.status === "overridden" && entry.statusReason?.startsWith("overriddenBy:")) {
          const overriderId = entry.statusReason.slice("overriddenBy:".length);
          const overrider = keyItem.entries.find(e => e.effectId === overriderId);
          metaInfo.append(el("span", "rl-muted", t("RULELENS.Effects.OverriddenBy", {name: overrider?.effectName ?? overriderId})));
        }

        // Origin & Truesight
        const originBar = el("div", "rl-entry__origin");
        if (entry.originStatus === "resolved" && entry.originUuid) {
          const originBtn = actionButton({
            action: "open-doc",
            label: `${t("RULELENS.Effects.Origin")}: ${entry.originName ?? entry.originUuid}`,
            iconClass: "fa-solid fa-arrow-up-right-from-square",
            className: "rl-btn rl-btn--link"
          });
          originBtn.dataset.ruleLensUuid = entry.originUuid;
          originBar.append(originBtn);
        } else if (entry.originStatus === "orphaned") {
          originBar.append(el("span", "rl-badge rl-badge--warn", `${t("RULELENS.Effects.OriginOrphaned")}: ${entry.originUuid ?? ""}`));
        } else if (entry.originStatus === "compendiumPending") {
          originBar.append(el("span", "rl-muted", `${t("RULELENS.Effects.OriginPending")}: ${entry.originUuid ?? ""}`));
        } else {
          originBar.append(el("span", "rl-muted", t("RULELENS.Effects.OriginNone")));
        }

        if (entry.canonicalIdentity) {
          const names = Array.isArray(entry.canonicalIdentity.names) ? entry.canonicalIdentity.names : [];
          const label = String(names[0] ?? entry.canonicalIdentity.identifier ?? entry.canonicalIdentity.key ?? "");
          if (label) {
            originBar.append(el("span", "rl-badge rl-badge--truesight", t("RULELENS.Effects.TruesightTag", {name: label})));
          }
        }

        if (entry.status === "customRuntime" && runtimeMonitorApi && typeof runtimeMonitorApi.open === "function") {
          const hookBtn = actionButton({
            action: "open-runtime-monitor-hook",
            label: t("RULELENS.Effects.ViewRuntimeHook"),
            iconClass: "fa-solid fa-gauge-high",
            className: "rl-btn rl-btn--chip"
          });
          hookBtn.dataset.ruleLensHook = "applyActiveEffect";
          originBar.append(hookBtn);
        }

        row.append(mainInfo, metaInfo, originBar);
        table.append(row);
      }

      card.append(table);
      keysContainer.append(card);
    }

    wrap.append(keysContainer);
    return wrap;
  }

  /**
   * @param {string} label
   * @param {string} value
   * @returns {HTMLElement}
   */
  #valuePill(label, value) {
    const pill = el("span", "rl-kv");
    pill.append(el("span", "rl-kv__label", label), el("code", "rl-kv__value", value));
    return pill;
  }

  /**
   * Build the recursive Roll breakdown view.
   * @param {RollExplanation} data
   * @returns {HTMLElement}
   */
  #buildRollView(data) {
    const wrap = el("div", "rl-roll");
    const chatLensApi = getPeerApi("chat-lens", this.#env.peers);
    const eventTraceApi = getPeerApi("event-trace", this.#env.peers);
    const runtimeMonitorApi = getPeerApi("runtime-monitor", this.#env.peers);

    const headCard = el("section", "rl-card rl-roll__head");
    const stats = el("div", "rl-roll__stats");
    stats.append(
      this.#valuePill(t("RULELENS.Roll.Formula"), data.formula || "—"),
      this.#valuePill(t("RULELENS.Roll.Total"), data.total !== null ? String(data.total) : "—")
    );
    if (data.isDeterministic) {
      stats.append(el("span", "rl-badge rl-badge--info", t("RULELENS.Roll.Deterministic")));
    }

    const peerActions = el("div", "rl-roll__peers");
    if (chatLensApi && typeof chatLensApi.focusMessage === "function") {
      const focusBtn = actionButton({
        action: "chat-lens-focus",
        label: t("RULELENS.Roll.FocusMessage"),
        iconClass: "fa-solid fa-crosshairs",
        className: "rl-btn rl-btn--chip"
      });
      focusBtn.dataset.ruleLensMessageId = data.messageId;
      peerActions.append(focusBtn);
    }
    if (chatLensApi && typeof chatLensApi.openDetails === "function") {
      const detailsBtn = actionButton({
        action: "chat-lens-details",
        label: t("RULELENS.Roll.ViewDetails"),
        iconClass: "fa-solid fa-circle-info",
        className: "rl-btn rl-btn--chip"
      });
      detailsBtn.dataset.ruleLensMessageId = data.messageId;
      peerActions.append(detailsBtn);
    }
    if (eventTraceApi && typeof eventTraceApi.open === "function") {
      const traceBtn = actionButton({
        action: "open-event-trace-msg",
        label: t("RULELENS.Roll.TraceMessage"),
        iconClass: "fa-solid fa-clock-rotate-left",
        className: "rl-btn rl-btn--chip"
      });
      traceBtn.dataset.ruleLensMessageId = data.messageId;
      peerActions.append(traceBtn);
    }

    headCard.append(stats);
    if (peerActions.children.length) headCard.append(peerActions);

    if (data.rollCount > 1) {
      const switcher = el("div", "rl-roll__switcher");
      for (let i = 0; i < data.rollCount; i++) {
        const btn = actionButton({
          action: "select-roll-index",
          label: t("RULELENS.Roll.RollIndex", {index: i + 1}),
          className: `rl-chip${i === data.rollIndex ? " is-active" : ""}`,
          pressed: i === data.rollIndex
        });
        btn.dataset.ruleLensRollIndex = String(i);
        switcher.append(btn);
      }
      headCard.append(switcher);
    }
    wrap.append(headCard);

    // Recursive term tree
    const treeSection = el("section", "rl-card");
    treeSection.append(this.#buildRollTree(data.nodes));
    wrap.append(treeSection);

    // Options & flag scopes
    const metaCard = el("section", "rl-card rl-roll__meta");
    const optGroup = el("div", "rl-meta-block");
    optGroup.append(el("h3", "", t("RULELENS.Roll.OptionsTitle")));
    const optEntries = Object.entries(data.rollOptions ?? {});
    if (!optEntries.length) {
      optGroup.append(el("span", "rl-muted", t("RULELENS.Roll.NoFlags")));
    } else {
      const list = el("div", "rl-tag-row");
      for (const [k, v] of optEntries) {
        list.append(this.#valuePill(k, formatValue(v)));
      }
      optGroup.append(list);
    }

    const flagGroup = el("div", "rl-meta-block");
    flagGroup.append(el("h3", "", t("RULELENS.Roll.FlagsTitle")));
    if (!data.flagScopes.length) {
      flagGroup.append(el("span", "rl-muted", t("RULELENS.Roll.NoFlags")));
    } else {
      const list = el("div", "rl-tag-row");
      const canJumpRuntime = Boolean(runtimeMonitorApi && typeof runtimeMonitorApi.open === "function");
      for (const scope of data.flagScopes) {
        if (canJumpRuntime) {
          const btn = actionButton({
            action: "open-runtime-monitor-module",
            label: t("RULELENS.Roll.InspectModule", {module: scope}),
            iconClass: "fa-solid fa-gauge-high",
            className: "rl-btn rl-btn--chip"
          });
          btn.dataset.ruleLensModule = scope;
          list.append(btn);
        } else {
          list.append(el("span", "rl-badge rl-badge--subtle", scope));
        }
      }
      flagGroup.append(list);
    }

    metaCard.append(optGroup, flagGroup);
    wrap.append(metaCard);
    return wrap;
  }

  /**
   * Build recursive DOM tree for RollNodes.
   * @param {RollNode[]} nodes
   * @returns {HTMLElement}
   */
  #buildRollTree(nodes) {
    const ul = el("ul", "rl-roll-tree");
    for (const node of nodes) {
      const li = el("li", `rl-roll-node rl-roll-node--${node.kind}`);
      const head = el("div", "rl-roll-node__head");
      head.append(
        el("span", "rl-badge rl-badge--kind", t(`RULELENS.RollNode.${node.kind}`)),
        el("code", "rl-roll-node__expr", node.expression)
      );
      if (node.flavor) {
        head.append(el("span", "rl-badge rl-badge--flavor", node.flavor));
      }
      if (node.modifiers?.length) {
        head.append(el("span", "rl-muted", node.modifiers.join(" ")));
      }
      if (node.total !== undefined && node.total !== null) {
        head.append(el("span", "rl-roll-node__total", `= ${node.total}`));
      }
      li.append(head);

      if (node.results?.length) {
        const diceRow = el("div", "rl-dice-row");
        for (const die of node.results) {
          const flags = [];
          if (die.active) flags.push("active");
          if (die.discarded) flags.push("discarded");
          if (die.rerolled) flags.push("rerolled");
          if (die.exploded) flags.push("exploded");
          if (die.success) flags.push("success");
          if (die.failure) flags.push("failure");
          const classes = ["rl-die", ...flags.map(f => `rl-die--${f}`)].join(" ");
          const dieEl = el("span", classes);
          dieEl.append(el("span", "rl-die__label", die.label));

          const flagLabels = [];
          if (die.discarded) flagLabels.push(t("RULELENS.Roll.DieDiscarded"));
          else if (die.rerolled) flagLabels.push(t("RULELENS.Roll.DieRerolled"));
          else if (die.active) flagLabels.push(t("RULELENS.Roll.DieActive"));
          if (die.exploded) flagLabels.push(t("RULELENS.Roll.DieExploded"));
          if (die.success) flagLabels.push(t("RULELENS.Roll.DieSuccess"));
          if (die.failure) flagLabels.push(t("RULELENS.Roll.DieFailure"));
          if (die.count !== undefined) flagLabels.push(`×${die.count}`);
          dieEl.title = flagLabels.join(" · ");
          if (die.exploded || die.discarded || die.rerolled || die.success || die.failure) {
            const tagText = [
              die.discarded ? "D" : "",
              die.rerolled ? "R" : "",
              die.exploded ? "!" : "",
              die.success ? "✓" : "",
              die.failure ? "✗" : ""
            ].filter(Boolean).join("");
            if (tagText) dieEl.append(el("sub", "rl-die__mark", tagText));
          }
          diceRow.append(dieEl);
        }
        li.append(diceRow);
      }

      if (node.subRolls?.length) {
        const subWrap = el("div", "rl-roll-children");
        subWrap.append(el("span", "rl-muted rl-roll-children__label", t("RULELENS.Roll.SubRolls")));
        for (const sub of node.subRolls) {
          subWrap.append(this.#buildRollTree(sub.nodes));
        }
        li.append(subWrap);
      }

      if (node.roll) {
        const childWrap = el("div", "rl-roll-children");
        childWrap.append(this.#buildRollTree(node.roll.nodes));
        li.append(childWrap);
      }

      if (node.rolls?.length) {
        const childrenWrap = el("div", "rl-roll-children");
        for (const sub of node.rolls) {
          childrenWrap.append(this.#buildRollTree(sub.nodes));
        }
        li.append(childrenWrap);
      }

      ul.append(li);
    }
    return ul;
  }

  /**
   * Build the ownership and canvas visibility view.
   * @param {VisibilityExplanation} data
   * @returns {HTMLElement}
   */
  #buildVisibilityView(data) {
    const wrap = el("div", "rl-visibility");
    const runtimeGame = typeof game !== "undefined" ? game : undefined;
    const viewer = this.#env?.viewer ?? runtimeGame?.user;
    const isGM = Boolean(viewer?.isGM);

    // Perspective switcher (GM only)
    const perspBar = el("div", "rl-perspective-bar");
    perspBar.append(el("span", "rl-perspective__label", t("RULELENS.Visibility.Perspective")));
    if (isGM) {
      const select = document.createElement("select");
      select.className = "rl-select";
      select.dataset.ruleLensRole = "perspective";
      select.setAttribute("aria-label", t("RULELENS.Visibility.Perspective"));

      const selfOpt = document.createElement("option");
      selfOpt.value = "";
      selfOpt.textContent = t("RULELENS.Visibility.PerspectiveSelf");
      select.append(selfOpt);

      const allOpt = document.createElement("option");
      allOpt.value = ALL_USERS_SENTINEL;
      allOpt.textContent = t("RULELENS.Visibility.PerspectiveAll");
      select.append(allOpt);

      const usersRaw = this.#env?.users ?? runtimeGame?.users ?? [];
      for (const u of Array.from(usersRaw?.values ? usersRaw.values() : usersRaw)) {
        if (!u?.id) continue;
        const opt = document.createElement("option");
        opt.value = String(u.id);
        opt.textContent = String(u.name ?? u.id);
        select.append(opt);
      }
      select.value = this.#visibilityUserId ?? "";
      perspBar.append(select);
    } else {
      perspBar.append(el("span", "rl-badge rl-badge--info", t("RULELENS.Visibility.PerspectiveSelf")));
    }
    wrap.append(perspBar);

    // Ownership card
    const ownCard = el("section", "rl-card");
    ownCard.append(el("h3", "", t("RULELENS.Visibility.OwnershipTitle")));
    if (data.folderNote === "staticBatchOnly") {
      const note = el("div", "rl-callout rl-callout--info");
      note.append(icon("fa-solid fa-folder-tree"), el("span", "", t("RULELENS.Visibility.FolderNote")));
      ownCard.append(note);
    }

    const table = el("table", "rl-table");
    const thead = el("thead");
    const headTr = el("tr");
    for (const label of [
      t("RULELENS.Visibility.User"),
      t("RULELENS.Visibility.Level"),
      t("RULELENS.Visibility.Source"),
      t("RULELENS.Visibility.Factors")
    ]) {
      headTr.append(el("th", "", label));
    }
    thead.append(headTr);
    const tbody = el("tbody");
    for (const entry of data.ownership) {
      const tr = el("tr");
      tr.append(
        el("td", "", entry.userName || entry.userId),
        el("td", "", t(`RULELENS.OwnershipLevel.${entry.levelLabel}`)),
        el("td", "", t(`RULELENS.OwnershipSource.${entry.source}`)),
        el("td", "rl-factors-cell", entry.factors.join(" → "))
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    ownCard.append(table);
    wrap.append(ownCard);

    // Canvas visibility card
    const canvasCard = el("section", "rl-card");
    canvasCard.append(el("h3", "", t("RULELENS.Visibility.CanvasTitle")));
    if (data.canvas === null) {
      canvasCard.append(el("p", "rl-muted", t("RULELENS.Visibility.NotCanvas")));
    } else if (!Array.isArray(data.canvas) && data.canvas.status === "sceneNotViewed") {
      canvasCard.append(el("p", "rl-muted", t("RULELENS.Visibility.SceneNotViewed")));
    } else if (Array.isArray(data.canvas)) {
      const hasEstimated = data.canvas.some(item => item.fidelity === "estimated");
      if (hasEstimated) {
        const estNote = el("div", "rl-callout rl-callout--warn");
        estNote.append(icon("fa-solid fa-circle-exclamation"), el("span", "", t("RULELENS.Visibility.EstimatedHint")));
        canvasCard.append(estNote);
      }

      const userNames = new Map(data.ownership.map(o => [o.userId, o.userName]));
      const visList = el("div", "rl-vis-list");
      for (const item of data.canvas) {
        const row = el("div", `rl-vis-item${item.visible ? " is-visible" : " is-hidden"}`);
        const rowHead = el("div", "rl-vis-item__head");
        rowHead.append(
          el("strong", "", userNames.get(item.userId) ?? item.userId),
          el("span", `rl-badge ${item.visible ? "rl-badge--ok" : "rl-badge--warn"}`,
            item.visible ? t("RULELENS.Visibility.Visible") : t("RULELENS.Visibility.Hidden")),
          el("span", `rl-badge rl-badge--fidelity-${item.fidelity}`,
            item.fidelity === "exact" ? t("RULELENS.Visibility.FidelityExact") : t("RULELENS.Visibility.FidelityEstimated"))
        );

        const decisive = el("div", "rl-vis-item__decisive");
        decisive.append(
          el("span", "rl-kv__label", `${t("RULELENS.Visibility.Decisive")}: `),
          el("span", "", this.#formatFactor(item.decisiveFactor))
        );

        const observers = el("div", "rl-vis-item__observers");
        observers.append(
          el("span", "rl-kv__label", `${t("RULELENS.Visibility.Observers")}: `),
          el("span", "", item.observerTokens.length ? item.observerTokens.join(", ") : t("RULELENS.Visibility.None"))
        );

        const stepList = el("ul", "rl-steps");
        for (const step of item.steps) {
          stepList.append(el("li", "", step));
        }
        row.append(rowHead, decisive, observers, stepList);
        visList.append(row);
      }
      canvasCard.append(visList);
    }

    wrap.append(canvasCard);
    return wrap;
  }

  /**
   * Format a decisive factor ID into localized label when known.
   * @param {string} factor
   * @returns {string}
   */
  #formatFactor(factor) {
    if (factor.startsWith("detectionMode:")) {
      return t("RULELENS.Factor.detectionMode", {id: factor.slice("detectionMode:".length)});
    }
    const key = `RULELENS.Factor.${factor}`;
    const localized = t(key);
    return localized === key ? factor : localized;
  }

  /**
   * Wire private event delegation onto a rendered shell element.
   * @param {HTMLElement} shell
   */
  #wireShellEvents(shell) {
    shell.addEventListener("click", event => {
      const target = /** @type {HTMLElement | null} */ (event.target);
      const btn = /** @type {HTMLElement | null} */ (target?.closest?.("[data-rule-lens-action]"));
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      void this.#handleAction(btn.dataset.ruleLensAction ?? "", btn);
    });

    shell.addEventListener("input", event => {
      const target = /** @type {HTMLInputElement | null} */ (event.target);
      if (target?.dataset?.ruleLensRole !== "key-filter") return;
      this.#effectKeyQuery = target.value;
      const cursor = target.selectionStart ?? target.value.length;
      const newShell = this.#buildShell();
      this.#shell = newShell;
      const content = /** @type {HTMLElement | null} */ (this.element?.querySelector(".window-content") ?? this.element);
      if (content) {
        this.#replaceShell(content, newShell, {preserveScroll: true});
        const newInput = /** @type {HTMLInputElement | null} */ (newShell.querySelector('[data-rule-lens-role="key-filter"]'));
        newInput?.focus({preventScroll: true});
        newInput?.setSelectionRange?.(cursor, cursor);
      }
    });

    shell.addEventListener("change", event => {
      const target = /** @type {HTMLSelectElement | null} */ (event.target);
      if (target?.dataset?.ruleLensRole !== "perspective") return;
      const val = target.value;
      this.#visibilityUserId = val ? val : null;
      if (this.#target?.type === "visibility") {
        void this.inspect({
          type: "visibility",
          uuid: this.#target.uuid,
          userId: this.#visibilityUserId
        });
      }
    });

    shell.addEventListener("keydown", event => {
      const target = /** @type {HTMLElement | null} */ (event.target);
      if (event.key === "Escape" && target?.dataset?.ruleLensRole === "key-filter" && this.#effectKeyQuery) {
        event.preventDefault();
        event.stopPropagation();
        this.#effectKeyQuery = "";
        void this.render({force: true});
        return;
      }
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && target?.dataset?.ruleLensTab) {
        event.preventDefault();
        const idx = TABS.indexOf(/** @type {any} */ (target.dataset.ruleLensTab));
        const delta = event.key === "ArrowRight" ? 1 : -1;
        const nextTab = TABS[(idx + delta + TABS.length) % TABS.length];
        void this.#switchTab(nextTab, true);
      }
    });
  }

  /**
   * Handle a delegated private action.
   * @param {string} action
   * @param {HTMLElement} btn
   */
  async #handleAction(action, btn) {
    switch (action) {
      case "select-tab": {
        const tab = btn.dataset.ruleLensTab;
        if (tab === "effects" || tab === "roll" || tab === "visibility") {
          await this.#switchTab(tab, true);
        }
        break;
      }
      case "toggle-sync":
        this.#syncSelection = !this.#syncSelection;
        if (this.#syncSelection) {
          const def = resolveDefaultTarget();
          if (def) {
            await this.inspect(def);
            return;
          }
        }
        await this.render({force: true});
        break;
      case "refresh":
        await this.refresh();
        break;
      case "export-snapshot":
        this.#exportSnapshot();
        break;
      case "set-effect-filter": {
        const mode = btn.dataset.ruleLensFilter;
        if (mode === "all" || mode === "anomalies") {
          this.#effectFilterMode = mode;
          await this.render({force: true});
        }
        break;
      }
      case "clear-key-filter":
        this.#effectKeyQuery = "";
        await this.render({force: true});
        break;
      case "jump-anomaly": {
        const key = btn.dataset.ruleLensKey ?? "";
        const effectId = btn.dataset.ruleLensEffectId ?? "";
        if (key) {
          this.#effectKeyQuery = key;
          await this.render({force: true});
        }
        const targetRow = this.#shell?.querySelector(`[data-rule-lens-effect-id="${effectId}"]`);
        targetRow?.scrollIntoView?.({block: "nearest"});
        break;
      }
      case "open-doc": {
        const uuid = btn.dataset.ruleLensUuid;
        if (!uuid) break;
        const resolver = this.#env?.resolveUuid ?? globalThis.foundry?.utils?.fromUuid ?? globalThis.fromUuid;
        if (typeof resolver === "function") {
          const doc = await resolver(uuid).catch(() => null);
          doc?.sheet?.render?.({force: true});
        }
        break;
      }
      case "select-roll-index": {
        const idx = Number(btn.dataset.ruleLensRollIndex ?? 0);
        if (this.#target?.type === "roll" && Number.isInteger(idx) && idx >= 0) {
          await this.inspect({type: "roll", messageId: this.#target.messageId, rollIndex: idx});
        }
        break;
      }
      case "chat-lens-focus": {
        const messageId = btn.dataset.ruleLensMessageId;
        const api = getPeerApi("chat-lens", this.#env.peers);
        if (messageId && typeof api?.focusMessage === "function") {
          await api.focusMessage(messageId);
        }
        break;
      }
      case "chat-lens-details": {
        const messageId = btn.dataset.ruleLensMessageId;
        const api = getPeerApi("chat-lens", this.#env.peers);
        if (messageId && typeof api?.openDetails === "function") {
          await api.openDetails(messageId);
        }
        break;
      }
      case "open-event-trace-doc": {
        const uuid = btn.dataset.ruleLensUuid;
        const api = getPeerApi("event-trace", this.#env.peers);
        if (uuid && typeof api?.open === "function") {
          await api.open({uuid});
        }
        break;
      }
      case "open-event-trace-msg": {
        const messageId = btn.dataset.ruleLensMessageId;
        const api = getPeerApi("event-trace", this.#env.peers);
        if (messageId && typeof api?.open === "function") {
          await api.open({messageId});
        }
        break;
      }
      case "open-runtime-monitor-module": {
        const moduleId = btn.dataset.ruleLensModule;
        const api = getPeerApi("runtime-monitor", this.#env.peers);
        if (moduleId && typeof api?.open === "function") {
          await api.open({moduleId});
        }
        break;
      }
      case "open-runtime-monitor-hook": {
        const hookName = btn.dataset.ruleLensHook;
        const api = getPeerApi("runtime-monitor", this.#env.peers);
        if (hookName && typeof api?.open === "function") {
          await api.open({hookName});
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * Switch active explanation tab, reusing compatible UUID targets when switching
   * between effects and visibility.
   * @param {"effects" | "roll" | "visibility"} tab
   * @param {boolean} [focusTab]
   */
  async #switchTab(tab, focusTab = false) {
    this.#activeTab = tab;
    if ((tab === "effects" || tab === "visibility") && (this.#target?.type === "effects" || this.#target?.type === "visibility")) {
      const nextTarget = tab === "visibility"
        ? {type: /** @type {const} */ ("visibility"), uuid: this.#target.uuid, userId: this.#visibilityUserId}
        : {type: /** @type {const} */ ("effects"), uuid: this.#target.uuid, path: null};
      await this.inspect(nextTarget);
    } else if (this.#tabTargets[tab]) {
      await this.inspect(this.#tabTargets[tab]);
    } else {
      await this.render({force: true});
    }
    if (focusTab) {
      const tabBtn = /** @type {HTMLElement | null} */ (this.#shell?.querySelector(`[data-rule-lens-tab="${tab}"]`));
      tabBtn?.focus?.();
    }
  }

  /**
   * Build and export a JSON snapshot of the current access-gated explanation.
   */
  #exportSnapshot() {
    if (!this.#explanation) return;
    const envelope = buildSnapshot(this.#explanation, this.#env);
    const json = JSON.stringify(envelope, null, 2);
    const filename = `${MODULE_ID}-${this.#explanation.kind}-${Date.now()}.json`;

    if (typeof this.#env?.onExportSnapshot === "function") {
      this.#env.onExportSnapshot(envelope, filename);
    } else if (typeof globalThis.foundry?.utils?.saveDataToFile === "function") {
      globalThis.foundry.utils.saveDataToFile(json, "application/json", filename);
    } else if (typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function") {
      const blob = new Blob([json], {type: "application/json"});
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL?.(url);
    }
    (typeof ui !== "undefined" ? ui : undefined)?.notifications?.info?.(t("RULELENS.Toolbar.Exported", {name: filename}));
  }
}

/**
 * Get the singleton RuleLensApp instance if created.
 * @returns {RuleLensApp | null}
 */
export function getRuleLensApp() {
  return singletonApp;
}

/**
 * Open or focus the singleton RuleLensApp panel, optionally inspecting a target.
 * @param {RuleTargetRef | null} [target]
 * @param {Record<string, any>} [options]
 * @returns {Promise<RuleLensApp>}
 */
export async function openRuleLens(target = null, options = {}) {
  if (!singletonApp) {
    singletonApp = new RuleLensApp(options);
  }
  const effectiveTarget = target ?? singletonApp.currentTarget ?? resolveDefaultTarget();
  if (effectiveTarget) {
    await singletonApp.inspect(effectiveTarget);
  } else {
    await singletonApp.render({force: true});
  }
  return singletonApp;
}
