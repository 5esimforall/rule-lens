// @ts-check

/**
 * Foundry VTT V13 module entrypoint for Rule Lens.
 * Registers settings menu, keybinding, native context menus, sheet header
 * controls, TokenHUD / SceneControls triggers, live refresh hooks, optional
 * sidebar-layout action, and the read-only public RuleLensApi.
 */

import {hasPermission, isTokenConcealed} from "./access.mjs";
import {MODULE_ID} from "./constants.mjs";
import {explainTarget} from "./explain.mjs";
import {getRuleLensApp, openRuleLens, resolveDefaultTarget} from "./panel.mjs";

/** @typedef {import('../../types/api.d.ts').RuleLensApi} RuleLensApi */
/** @typedef {import('../../types/api.d.ts').RuleTargetRef} RuleTargetRef */

const BaseApplicationV2 = /** @type {typeof foundry.applications.api.ApplicationV2} */ (
  globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {}
);

/**
 * Menu launcher shim required by game.settings.registerMenu so opening
 * from Settings always delegates to the singleton RuleLensApp instance.
 */
class RuleLensMenuLauncher extends BaseApplicationV2 {
  /** @override */
  async render() {
    await openRuleLens();
    return this;
  }
}

/**
 * Extract a DOM element from an HTMLElement or jQuery-like wrapper.
 * @param {any} html
 * @returns {HTMLElement | null}
 */
function toHtmlElement(html) {
  if (!html) return null;
  if (typeof HTMLElement !== "undefined" && html instanceof HTMLElement) return html;
  if (typeof html.querySelector === "function") return html;
  if (html[0] && typeof html[0].querySelector === "function") return html[0];
  return null;
}

/**
 * Resolve a directory entry document from a context menu target element.
 * @param {foundry.applications.sidebar.DocumentDirectory.Any | null | undefined} app
 * @param {any} li
 * @param {"actors" | "items" | "journal"} fallbackCollection
 * @returns {any}
 */
function resolveDirectoryDocument(app, li, fallbackCollection) {
  const el = toHtmlElement(li);
  const entry = /** @type {HTMLElement | null} */ (el?.closest?.("[data-entry-id]") ?? el);
  const id = entry?.dataset?.entryId ?? entry?.dataset?.documentId;
  if (!id) return null;
  const runtimeGame = typeof game !== "undefined" ? game : undefined;
  const collection = app?.collection ?? runtimeGame?.[fallbackCollection];
  return collection?.get?.(id) ?? null;
}

/**
 * Build the public RuleLensApi bound to types/api.d.ts.
 * @returns {RuleLensApi}
 */
export function createRuleLensApi() {
  return /** @type {RuleLensApi} */ (Object.freeze({
    open: (/** @type {RuleTargetRef | undefined} */ target) => openRuleLens(target ?? null),
    explain: (/** @type {RuleTargetRef} */ target) => explainTarget(target)
  }));
}

/**
 * Extract chat message ID from a chat context menu list item element.
 * @param {any} li
 * @returns {string | undefined}
 */
function resolveMessageId(li) {
  const el = toHtmlElement(li);
  const msgEl = /** @type {HTMLElement | null} */ (el?.closest?.("[data-message-id]") ?? el);
  return msgEl?.dataset?.messageId;
}

/**
 * Register all Foundry init-phase hooks, menus, and keybindings.
 */
export function registerInitHooks() {
  Hooks.once("init", () => {
    game.settings?.registerMenu?.(MODULE_ID, "open", {
      name: "RULELENS.Settings.Open.Name",
      label: "RULELENS.Settings.Open.Label",
      hint: "RULELENS.Settings.Open.Hint",
      icon: "fa-solid fa-magnifying-glass-chart",
      type: RuleLensMenuLauncher,
      restricted: false
    });

    game.keybindings?.register?.(MODULE_ID, "open", {
      name: "RULELENS.Keybinding.Open.Name",
      hint: "RULELENS.Keybinding.Open.Hint",
      editable: [],
      onDown: () => {
        void openRuleLens();
        return true;
      }
    });
  });

  // Chat message context menu: only shown on rolls whose content is visible to the current user.
  Hooks.on("getChatMessageContextOptions", (_app, options) => {
    if (!Array.isArray(options)) return;
    options.push({
      name: "RULELENS.Context.ExplainRoll",
      icon: '<i class="fa-solid fa-dice-d20"></i>',
      condition: (/** @type {any} */ li) => {
        const messageId = resolveMessageId(li);
        const msg = messageId ? game.messages?.get?.(messageId) : null;
        return Boolean(msg && msg.isRoll && msg.isContentVisible);
      },
      callback: (/** @type {any} */ li) => {
        const messageId = resolveMessageId(li);
        if (messageId) void openRuleLens({type: "roll", messageId, rollIndex: 0});
      }
    });
  });

  // Directory context menus (V13 fires specific document hooks).
  /**
   * @param {foundry.applications.sidebar.DocumentDirectory.Any} app
   * @param {foundry.applications.ux.ContextMenu.Entry<HTMLElement>[]} options
   * @param {"actors" | "items" | "journal"} collectionName
   * @param {boolean} supportsEffects
   */
  const attachDirectoryContextOptions = (app, options, collectionName, supportsEffects) => {
    if (!Array.isArray(options)) return;
    if (supportsEffects) {
      options.push({
        name: "RULELENS.Context.ExplainEffects",
        icon: '<i class="fa-solid fa-wand-magic-sparkles"></i>',
        condition: li => {
          const doc = resolveDirectoryDocument(app, li, collectionName);
          return Boolean(doc && hasPermission(doc, game.user, "OBSERVER"));
        },
        callback: li => {
          const doc = resolveDirectoryDocument(app, li, collectionName);
          if (doc?.uuid) void openRuleLens({type: "effects", uuid: doc.uuid});
        }
      });
    }
    options.push({
      name: "RULELENS.Context.ExplainVisibility",
      icon: '<i class="fa-solid fa-eye"></i>',
      condition: li => {
        const doc = resolveDirectoryDocument(app, li, collectionName);
        return Boolean(doc && hasPermission(doc, game.user, "LIMITED"));
      },
      callback: li => {
        const doc = resolveDirectoryDocument(app, li, collectionName);
        if (doc?.uuid) void openRuleLens({type: "visibility", uuid: doc.uuid});
      }
    });
  };

  Hooks.on("getActorContextOptions", (app, options) => attachDirectoryContextOptions(app, options, "actors", true));
  Hooks.on("getItemContextOptions", (app, options) => attachDirectoryContextOptions(app, options, "items", true));
  Hooks.on("getJournalEntryContextOptions", (app, options) => attachDirectoryContextOptions(app, options, "journal", false));

  // Document sheet V2 header controls (deduplicated across parent/child class hook calls).
  /**
   * @param {foundry.applications.api.DocumentSheetV2.Any} sheet
   * @param {foundry.applications.api.ApplicationV2.HeaderControlsEntry[]} controls
   */
  const attachSheetHeaderControls = (sheet, controls) => {
    if (!Array.isArray(controls)) return;
    const doc = sheet?.document;
    const docUuid = doc?.uuid;
    if (!doc || !docUuid) return;
    const supportsEffects = ("effects" in doc && Boolean(doc.effects)) || doc.documentName === "Actor" || doc.documentName === "Item";

    if (supportsEffects && !controls.some(c => c.action === "rule-lens-effects")) {
      controls.push({
        action: "rule-lens-effects",
        icon: "fa-solid fa-wand-magic-sparkles",
        label: "RULELENS.Context.ExplainEffects",
        visible: () => hasPermission(doc, game.user, "OBSERVER"),
        onClick: () => {
          void openRuleLens({type: "effects", uuid: docUuid});
        }
      });
    }

    if (!controls.some(c => c.action === "rule-lens-visibility")) {
      controls.push({
        action: "rule-lens-visibility",
        icon: "fa-solid fa-eye",
        label: "RULELENS.Context.ExplainVisibility",
        visible: () => hasPermission(doc, game.user, "LIMITED"),
        onClick: () => {
          void openRuleLens({type: "visibility", uuid: docUuid});
        }
      });
    }
  };

  Hooks.on("getHeaderControlsActorSheetV2", attachSheetHeaderControls);
  Hooks.on("getHeaderControlsDocumentSheetV2", attachSheetHeaderControls);

  // Token HUD quick trigger (suppressed on hidden or secret tokens for non-GM).
  Hooks.on("renderTokenHUD", (hud, html) => {
    const root = toHtmlElement(html);
    if (!root) return;
    const tokenDoc = hud?.document ?? hud?.object?.document;
    const tokenUuid = tokenDoc?.uuid;
    if (!tokenUuid || isTokenConcealed(tokenDoc, game.user)) return;
    if (root.querySelector("[data-rule-lens-hud]")) return;

    const targetCol = root.querySelector(".col.right") ?? root;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "control-icon";
    btn.dataset.ruleLensHud = "inspect";
    const label = game.i18n?.localize?.("RULELENS.HUD.Inspect") ?? "Rule Lens";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    btn.dataset.tooltip = label;
    const iconEl = document.createElement("i");
    iconEl.className = "fa-solid fa-magnifying-glass-chart";
    btn.append(iconEl);
    btn.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const actorUuid = tokenDoc.actor?.uuid;
      if (event.shiftKey && tokenDoc.actor && actorUuid && hasPermission(tokenDoc.actor, game.user, "OBSERVER")) {
        void openRuleLens({type: "effects", uuid: actorUuid});
      } else {
        void openRuleLens({type: "visibility", uuid: tokenUuid});
      }
    });
    targetCol.append(btn);
  });

  // Scene Controls (V13 Record<string, SceneControl>).
  Hooks.on("getSceneControlButtons", controls => {
    const tokensControl = controls?.tokens;
    if (!tokensControl?.tools || typeof tokensControl.tools !== "object") return;
    tokensControl.tools["rule-lens"] = {
      name: "rule-lens",
      order: 99,
      title: "RULELENS.SceneTool.Open",
      icon: "fa-solid fa-magnifying-glass-chart",
      button: true,
      visible: true,
      onChange: () => {
        const target = resolveDefaultTarget();
        void openRuleLens(target);
      }
    };
  });

  // Debounced live refresh hooks (active only when panel is open and matching current target).
  Hooks.on("updateActor", actor => {
    const actorUuid = actor?.uuid ?? undefined;
    getRuleLensApp()?.scheduleRefresh({uuid: actorUuid, actorUuid});
  });

  const activeEffectHooks = /** @type {const} */ ([
    "createActiveEffect",
    "updateActiveEffect",
    "deleteActiveEffect"
  ]);
  for (const hookName of activeEffectHooks) {
    Hooks.on(hookName, (/** @type {ActiveEffect.Implementation} */ effect) => {
      const parent = effect?.parent;
      const grandParent = parent?.parent;
      getRuleLensApp()?.scheduleRefresh({
        uuid: parent?.uuid ?? undefined,
        actorUuid: (grandParent?.uuid ?? parent?.uuid) ?? undefined
      });
    });
  }

  Hooks.on("updateChatMessage", message => {
    getRuleLensApp()?.scheduleRefresh({messageId: message?.id ?? undefined});
  });

  Hooks.on("updateToken", tokenDoc => {
    const tokenUuid = tokenDoc?.uuid ?? undefined;
    getRuleLensApp()?.scheduleRefresh({
      uuid: tokenUuid,
      tokenUuid,
      actorUuid: tokenDoc?.actor?.uuid ?? undefined
    });
  });

  Hooks.on("sightRefresh", () => {
    getRuleLensApp()?.scheduleRefresh({type: "sightRefresh"});
  });

  Hooks.on("controlToken", (token, controlled) => {
    getRuleLensApp()?.onTokenControlChange(token, Boolean(controlled));
  });

  Hooks.once("ready", () => {
    const api = createRuleLensApi();
    const mod = game.modules?.get?.(MODULE_ID);
    if (mod?.active) mod.api = api;

    const sidebarLayout = game.modules?.get?.("sidebar-layout");
    if (sidebarLayout?.active && typeof sidebarLayout.api?.registerAction === "function") {
      sidebarLayout.api.registerAction({
        id: `${MODULE_ID}.open`,
        label: game.i18n?.localize?.("RULELENS.Sidebar.Open") ?? "Open Rule Lens",
        icon: "fa-solid fa-magnifying-glass-chart",
        onClick: () => {
          void api.open();
        }
      });
    }
  });
}

if (typeof Hooks !== "undefined") {
  registerInitHooks();
}
