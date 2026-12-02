import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { registerRuleLensHooks } from "../module/scripts/main.mjs";

function createTestEnvironment({
  isGM = false,
  userRole = 1,
  restrictPlayerPanelDelete = true,
  directDeleteAction = "disable",
  effectsPanelActive = true,
  allowRightClick = "1",
  allowRightClickingItemEffects = false,
  temporaryEffectsRightClickBehavior = "dialog",
  temporaryEffectsShiftRightClickBehavior = "delete",
  passiveEffectsRightClickBehavior = "disable",
  passiveEffectsShiftRightClickBehavior = "disable",
  effect = { id: "eff-1", name: "Bless", disabled: false, isTemporary: true, parent: null }
} = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <section id="effects-panel" class="effect-panel">
      <div class="effects-panel-container">
        <div class="effect-item" data-effect-id="${effect.id}">
          <div class="effect-icon-container temporary"><div class="icon"></div></div>
        </div>
      </div>
    </section>
    <section id="character-sheet">
      <a class="effect-control" data-action="delete">Delete on Sheet</a>
    </section>
  </body></html>`);

  class FakeItem {}
  if (effect.isItemEffect) {
    effect.parent = new FakeItem();
  }

  const updateCalls = [];
  const deleteCalls = [];
  const refreshCalls = [];
  const dialogWaitCalls = [];
  const notifications = { info: [], warn: [] };
  const registeredSettings = [];

  const runtimeEffect = {
    ...effect,
    update: async data => {
      updateCalls.push(data);
      if (typeof data.disabled === "boolean") runtimeEffect.disabled = data.disabled;
    },
    delete: async () => {
      deleteCalls.push(runtimeEffect.id);
    }
  };

  const settingValues = new Map([
    ["rule-lens.restrictPlayerPanelDelete", restrictPlayerPanelDelete],
    ["rule-lens.directDeleteAction", directDeleteAction],
    ["dfreds-effects-panel.allowRightClick", allowRightClick],
    ["dfreds-effects-panel.allowRightClickingItemEffects", allowRightClickingItemEffects],
    ["dfreds-effects-panel.temporaryEffectsRightClickBehavior", temporaryEffectsRightClickBehavior],
    ["dfreds-effects-panel.temporaryEffectsShiftRightClickBehavior", temporaryEffectsShiftRightClickBehavior],
    ["dfreds-effects-panel.passiveEffectsRightClickBehavior", passiveEffectsRightClickBehavior],
    ["dfreds-effects-panel.passiveEffectsShiftRightClickBehavior", passiveEffectsShiftRightClickBehavior]
  ]);

  const ruleLensModule = { id: "rule-lens", active: true, api: null };
  const dfredsModule = {
    id: "dfreds-effects-panel",
    active: effectsPanelActive,
    effectsPanel: { refresh: () => refreshCalls.push(true) }
  };

  const hookHandlers = new Map();
  const FakeHooks = {
    once(event, fn) {
      if (!hookHandlers.has(event)) hookHandlers.set(event, []);
      hookHandlers.get(event).push({ fn, once: true });
    },
    on(event, fn) {
      if (!hookHandlers.has(event)) hookHandlers.set(event, []);
      hookHandlers.get(event).push({ fn, once: false });
    },
    callAll(event, ...args) {
      const list = hookHandlers.get(event) ?? [];
      for (const entry of [...list]) {
        entry.fn(...args);
        if (entry.once) {
          const idx = list.indexOf(entry);
          if (idx >= 0) list.splice(idx, 1);
        }
      }
    }
  };

  const locales = {
    "EffectsPanel.DeleteOrDisableEffect": "Delete or Disable Effect",
    "EffectsPanel.Enable": "Enable",
    "RULELENS.Settings.DirectDeleteAction.Choices.disable": "Toggle Disable",
    "RULELENS.Settings.DirectDeleteAction.Choices.dialog": "Open Dialog",
    "RULELENS.Settings.DirectDeleteAction.Choices.block": "Block",
    "RULELENS.Settings.PanelDeleteRestrictedNote": "Restricted Note",
    "RULELENS.Dialog.DisableTitle": "Disable Effect",
    "RULELENS.Dialog.EnableTitle": "Enable Effect",
    "RULELENS.Dialog.DisablePrompt": "Disable {effect}?",
    "RULELENS.Dialog.EnablePrompt": "Enable {effect}?",
    "RULELENS.Dialog.DeleteOnSheetHint": "Delete on character sheet.",
    "RULELENS.Dialog.DisableButton": "Disable",
    "RULELENS.Dialog.EnableButton": "Enable",
    "RULELENS.Notice.DeleteRedirectedToDisable": "Redirected to disable.",
    "RULELENS.Notice.DeleteBlockedOnPanel": "Delete blocked."
  };

  const fakeGame = {
    user: { isGM, role: userRole, character: { allApplicableEffects: () => [runtimeEffect] } },
    modules: {
      get: id => (id === "rule-lens" ? ruleLensModule : id === "dfreds-effects-panel" ? dfredsModule : undefined)
    },
    settings: {
      settings: settingValues,
      register(ns, key, config) {
        registeredSettings.push({ ns, key, config });
      },
      get(ns, key) {
        return settingValues.get(`${ns}.${key}`);
      }
    },
    i18n: {
      localize: key => locales[key] ?? key,
      format: (key, data) => {
        let str = locales[key] ?? key;
        for (const [k, v] of Object.entries(data)) str = str.replaceAll(`{${k}}`, v);
        return str;
      }
    }
  };

  const fakeDialogV2 = {
    wait: async config => {
      dialogWaitCalls.push(config);
      return null;
    }
  };

  let clock = 1000;
  const controller = registerRuleLensHooks({
    Hooks: FakeHooks,
    game: fakeGame,
    canvas: { tokens: { controlled: [] } },
    ui: {
      notifications: {
        info: msg => notifications.info.push(msg),
        warn: msg => notifications.warn.push(msg)
      }
    },
    document: dom.window.document,
    DialogV2: fakeDialogV2,
    ItemClass: FakeItem,
    now: () => clock
  });

  FakeHooks.callAll("init");
  FakeHooks.callAll("ready");

  return {
    dom,
    controller,
    FakeHooks,
    ruleLensModule,
    runtimeEffect,
    registeredSettings,
    updateCalls,
    deleteCalls,
    refreshCalls,
    dialogWaitCalls,
    notifications,
    advanceClock: ms => {
      clock += ms;
    }
  };
}

function createRenderedDfredsDialog(dom, { title = "Delete or Disable Effect", effectName = "Bless" } = {}) {
  const dialog = dom.window.document.createElement("dialog");
  dialog.innerHTML = `
    <header class="window-header"><h1 class="window-title">${title}</h1></header>
    <form><div class="dialog-content"><p>Delete or disable ${effectName}?</p></div>
    <footer class="form-footer">
      <button type="submit" data-action="delete" autofocus><i class="fa-solid fa-trash"></i><span>Delete</span></button>
      <button type="submit" data-action="disable"><i class="fas fa-close"></i><span>Disable</span></button>
    </footer></form>
  `;
  const app = {
    title,
    options: {
      window: { title },
      buttons: { delete: { action: "delete" }, disable: { action: "disable" } },
      actions: { delete: () => {}, disable: () => {} }
    }
  };
  return { app, dialog };
}

test("init registers world settings and ready exposes policy-only RuleLensApi", () => {
  const env = createTestEnvironment();
  assert.equal(env.registeredSettings.length, 2);
  assert.deepEqual(
    env.registeredSettings.map(s => `${s.ns}.${s.key}:${s.config.scope}:${s.config.default}`),
    [
      "rule-lens.restrictPlayerPanelDelete:world:true",
      "rule-lens.directDeleteAction:world:disable"
    ]
  );

  assert.equal(typeof env.ruleLensModule.api.getPolicyState, "function");
  assert.equal("open" in env.ruleLensModule.api, false);
  assert.equal("explain" in env.ruleLensModule.api, false);
  assert.deepEqual(env.ruleLensModule.api.getPolicyState(), {
    active: true,
    effectsPanelActive: true,
    restrictPlayerPanelDelete: true,
    directDeleteAction: "disable",
    isRestrictedUser: true
  });
  env.controller.dispose();
});

test("player right-click dialog flow hides delete button while keeping disable functional", () => {
  const env = createTestEnvironment({ temporaryEffectsRightClickBehavior: "dialog" });
  const icon = env.dom.window.document.querySelector(".effect-icon-container");
  let bubbleReached = false;
  icon.addEventListener("contextmenu", () => {
    bubbleReached = true;
  });

  icon.dispatchEvent(new env.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  assert.equal(bubbleReached, true, "dialog mode allows DFreds listener to open DialogV2");

  const { app, dialog } = createRenderedDfredsDialog(env.dom);
  env.FakeHooks.callAll("renderDialogV2", app, dialog);

  assert.equal(dialog.querySelector('button[data-action="delete"]').hidden, true);
  assert.equal(dialog.querySelector('button[data-action="delete"]').disabled, true);
  assert.equal(app.options.buttons.delete, undefined);
  assert.equal(dialog.querySelector(".window-title").textContent, "Disable Effect");
  assert.equal(dialog.querySelector(".dialog-content p:not(.rule-lens-dialog-hint)").textContent, "Disable Bless?");
  assert.equal(dialog.querySelector(".rule-lens-dialog-hint").textContent, "Delete on character sheet.");
  assert.equal(env.deleteCalls.length, 0);
  env.controller.dispose();
});

test("player Shift+Right-Click direct delete is intercepted across disable, dialog, and block modes", async () => {
  // 1) disable fallback
  const envDisable = createTestEnvironment({ directDeleteAction: "disable" });
  const icon1 = envDisable.dom.window.document.querySelector(".effect-icon-container");
  let dfredsBubbleCalled = false;
  icon1.addEventListener("contextmenu", () => {
    dfredsBubbleCalled = true;
  });

  const evt1 = new envDisable.dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    shiftKey: true
  });
  icon1.dispatchEvent(evt1);
  await Promise.resolve();

  assert.equal(evt1.defaultPrevented, true);
  assert.equal(dfredsBubbleCalled, false, "capture listener prevents dfreds bubble handler from deleting");
  assert.equal(envDisable.deleteCalls.length, 0);
  assert.deepEqual(envDisable.updateCalls, [{ disabled: true }]);
  assert.deepEqual(envDisable.notifications.info, ["Redirected to disable."]);
  envDisable.controller.dispose();

  // 2) dialog fallback
  const envDialog = createTestEnvironment({ directDeleteAction: "dialog" });
  const icon2 = envDialog.dom.window.document.querySelector(".effect-icon-container");
  const evt2 = new envDialog.dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    shiftKey: true,
    clientX: 900,
    clientY: 120
  });
  icon2.dispatchEvent(evt2);
  await Promise.resolve();

  assert.equal(evt2.defaultPrevented, true);
  assert.equal(envDialog.deleteCalls.length, 0);
  assert.equal(envDialog.dialogWaitCalls.length, 1);
  assert.deepEqual(
    envDialog.dialogWaitCalls[0].buttons.map(b => b.action),
    ["disable"]
  );
  await envDialog.dialogWaitCalls[0].buttons[0].callback();
  assert.deepEqual(envDialog.updateCalls, [{ disabled: true }]);
  envDialog.controller.dispose();

  // 3) block fallback
  const envBlock = createTestEnvironment({ directDeleteAction: "block" });
  const icon3 = envBlock.dom.window.document.querySelector(".effect-icon-container");
  const evt3 = new envBlock.dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    shiftKey: true
  });
  icon3.dispatchEvent(evt3);
  await Promise.resolve();

  assert.equal(evt3.defaultPrevented, true);
  assert.equal(envBlock.deleteCalls.length, 0);
  assert.equal(envBlock.updateCalls.length, 0);
  assert.deepEqual(envBlock.notifications.warn, ["Delete blocked."]);
  envBlock.controller.dispose();
});

test("item effects with allowRightClickingItemEffects=false pass through to DFreds unaltered", () => {
  const env = createTestEnvironment({
    allowRightClickingItemEffects: false,
    directDeleteAction: "disable",
    effect: { id: "eff-item", name: "Shield of Faith", disabled: false, isTemporary: true, isItemEffect: true }
  });
  const itemEl = env.dom.window.document.querySelector(".effect-item");
  itemEl.setAttribute("data-effect-id", "eff-item");
  const icon = env.dom.window.document.querySelector(".effect-icon-container");

  let dfredsBubbleCalled = false;
  icon.addEventListener("contextmenu", () => {
    dfredsBubbleCalled = true;
  });

  icon.dispatchEvent(new env.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, shiftKey: true }));
  assert.equal(dfredsBubbleCalled, true);
  assert.equal(env.updateCalls.length, 0);
  assert.equal(env.notifications.info.length, 0);
  env.controller.dispose();
});

test("GM users, disabled policy, inactive dfreds-effects-panel, and character-sheet contextmenus pass through untouched", () => {
  for (const scenario of [
    { isGM: true },
    { restrictPlayerPanelDelete: false },
    { effectsPanelActive: false }
  ]) {
    const env = createTestEnvironment(scenario);
    const icon = env.dom.window.document.querySelector(".effect-icon-container");
    let bubbleCalled = false;
    icon.addEventListener("contextmenu", () => {
      bubbleCalled = true;
    });

    icon.dispatchEvent(new env.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, shiftKey: true }));
    assert.equal(bubbleCalled, true);
    assert.equal(env.updateCalls.length, 0);

    const { app, dialog } = createRenderedDfredsDialog(env.dom);
    env.FakeHooks.callAll("renderDialogV2", app, dialog);
    assert.equal(dialog.querySelector('button[data-action="delete"]').hidden, false);
    assert.ok(app.options.buttons.delete);
    env.controller.dispose();
  }

  // Unrelated character sheet right-click is untouched for players too
  const playerEnv = createTestEnvironment({ isGM: false });
  const sheetBtn = playerEnv.dom.window.document.querySelector('#character-sheet [data-action="delete"]');
  let sheetReached = false;
  sheetBtn.addEventListener("contextmenu", () => {
    sheetReached = true;
  });
  sheetBtn.dispatchEvent(new playerEnv.dom.window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, shiftKey: true }));
  assert.equal(sheetReached, true);
  assert.equal(playerEnv.updateCalls.length, 0);
  playerEnv.controller.dispose();
});

test("renderSettingsConfig sanitizes DFreds settings only for non-GM players when enforced", () => {
  const settingsMarkup = `
    <section>
      <div class="form-group">
        <select name="dfreds-effects-panel.temporaryEffectsShiftRightClickBehavior">
          <option value="dialog">Dialog</option>
          <option value="delete" selected>Delete</option>
          <option value="disable">Disable</option>
        </select>
      </div>
    </section>
  `;

  const playerEnv = createTestEnvironment({ isGM: false, directDeleteAction: "dialog" });
  const playerWrapper = playerEnv.dom.window.document.createElement("div");
  playerWrapper.innerHTML = settingsMarkup;
  playerEnv.FakeHooks.callAll("renderSettingsConfig", {}, playerWrapper);
  const playerSelect = playerWrapper.querySelector("select");
  assert.equal(playerSelect.value, "dialog");
  assert.equal(playerSelect.querySelector('option[value="delete"]').hidden, true);
  assert.equal(playerWrapper.querySelector(".rule-lens-settings-note").textContent, "Restricted Note");
  playerEnv.controller.dispose();

  const gmEnv = createTestEnvironment({ isGM: true });
  const gmWrapper = gmEnv.dom.window.document.createElement("div");
  gmWrapper.innerHTML = settingsMarkup;
  gmEnv.FakeHooks.callAll("renderSettingsConfig", {}, gmWrapper);
  const gmSelect = gmWrapper.querySelector("select");
  assert.equal(gmSelect.value, "delete");
  assert.equal(gmSelect.querySelector('option[value="delete"]').hidden, false);
  assert.equal(gmWrapper.querySelector(".rule-lens-settings-note"), null);
  gmEnv.controller.dispose();
});
