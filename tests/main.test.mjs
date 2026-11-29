import test from "node:test";
import assert from "node:assert/strict";
import {JSDOM} from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {url: "http://localhost/"});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;

class ApplicationV2 {
  static DEFAULT_OPTIONS = {position: {}};
  element = null;
  rendered = false;
  async render() {
    if (!this.element) {
      const frame = document.createElement("div");
      const content = document.createElement("div");
      content.className = "window-content";
      frame.append(content);
      this.element = frame;
      document.body.append(frame);
    }
    const content = this.element.querySelector(".window-content");
    const result = await this._renderHTML({}, {});
    this._replaceHTML(result, content, {});
    this.rendered = true;
    await this._onRender({}, {});
    return this;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
  async _onRender() {}
  _onClose() {}
  async close() { this.rendered = false; this.element?.remove(); this.element = null; this._onClose({}); return this; }
}

const hookHandlers = new Map();
globalThis.Hooks = {
  on(name, fn) {
    if (!hookHandlers.has(name)) hookHandlers.set(name, []);
    hookHandlers.get(name).push(fn);
    return hookHandlers.get(name).length;
  },
  once(name, fn) {
    return this.on(name, fn);
  }
};

const registeredMenus = [];
const registeredKeybindings = [];
const sidebarActions = [];

globalThis.foundry = {
  applications: {api: {ApplicationV2}},
  utils: {
    getProperty: (o, p) => p.split(".").reduce((a, k) => a?.[k], o),
    hasProperty: () => false
  }
};

const ruleLensModule = {id: "rule-lens", active: true, api: null};
const sidebarModule = {
  id: "sidebar-layout",
  active: true,
  api: {registerAction: cfg => sidebarActions.push(cfg)}
};

const messages = new Map([
  ["m-visible-roll", {id: "m-visible-roll", isRoll: true, isContentVisible: true, visible: true, rolls: []}],
  ["m-blind-roll", {id: "m-blind-roll", isRoll: true, isContentVisible: false, visible: true, rolls: []}],
  ["m-chat", {id: "m-chat", isRoll: false, isContentVisible: true, visible: true, rolls: []}]
]);

const actors = new Map([
  ["a-obs", {uuid: "Actor.a-obs", documentName: "Actor", name: "Obs", testUserPermission: (_u, perm) => perm === "OBSERVER" || perm === "LIMITED"}],
  ["a-lim", {uuid: "Actor.a-lim", documentName: "Actor", name: "Lim", testUserPermission: (_u, perm) => perm === "LIMITED"}],
  ["a-none", {uuid: "Actor.a-none", documentName: "Actor", name: "None", testUserPermission: () => false}]
]);

globalThis.game = {
  user: {id: "p1", isGM: false},
  users: [],
  messages,
  actors,
  items: new Map(),
  journal: new Map(),
  modules: new Map([
    ["rule-lens", ruleLensModule],
    ["sidebar-layout", sidebarModule]
  ]),
  i18n: {localize: k => k, format: k => k},
  settings: {
    registerMenu: (ns, key, data) => registeredMenus.push({ns, key, data})
  },
  keybindings: {
    register: (ns, key, data) => registeredKeybindings.push({ns, key, data})
  }
};

await import("../module/scripts/main.mjs");

test("main registers menus, keybindings, native hooks, TokenHUD gating, SceneControls, and sidebar-layout action", async () => {
  // Trigger init and ready
  for (const fn of hookHandlers.get("init") ?? []) fn();
  for (const fn of hookHandlers.get("ready") ?? []) fn();

  assert.equal(registeredMenus.length, 1);
  assert.equal(registeredMenus[0].ns, "rule-lens");
  assert.equal(registeredMenus[0].key, "open");

  assert.equal(registeredKeybindings.length, 1);
  assert.equal(registeredKeybindings[0].ns, "rule-lens");
  assert.equal(registeredKeybindings[0].key, "open");

  assert.ok(ruleLensModule.api);
  assert.equal(typeof ruleLensModule.api.open, "function");
  assert.equal(typeof ruleLensModule.api.explain, "function");

  assert.equal(sidebarActions.length, 1);
  assert.equal(sidebarActions[0].id, "rule-lens.open");
  assert.equal(typeof sidebarActions[0].onClick, "function");

  // Chat context menu gates strictly on isRoll && isContentVisible
  const chatOptions = [];
  for (const fn of hookHandlers.get("getChatMessageContextOptions") ?? []) fn({}, chatOptions);
  assert.equal(chatOptions.length, 1);
  const chatLi = id => {
    const li = document.createElement("li");
    li.dataset.messageId = id;
    return li;
  };
  assert.equal(chatOptions[0].condition(chatLi("m-visible-roll")), true);
  assert.equal(chatOptions[0].condition(chatLi("m-blind-roll")), false);
  assert.equal(chatOptions[0].condition(chatLi("m-chat")), false);

  // Actor context options gate OBSERVER for effects, LIMITED for visibility
  const actorOptions = [];
  for (const fn of hookHandlers.get("getActorContextOptions") ?? []) fn({collection: actors}, actorOptions);
  const actorLi = id => {
    const li = document.createElement("li");
    li.dataset.entryId = id;
    return li;
  };
  assert.equal(actorOptions[0].condition(actorLi("a-obs")), true);
  assert.equal(actorOptions[0].condition(actorLi("a-lim")), false);
  assert.equal(actorOptions[1].condition(actorLi("a-lim")), true);
  assert.equal(actorOptions[1].condition(actorLi("a-none")), false);

  // Sheet header controls deduplicate across DocumentSheetV2 and ActorSheetV2
  const controls = [];
  const sheet = {document: actors.get("a-obs")};
  for (const fn of hookHandlers.get("getHeaderControlsActorSheetV2") ?? []) fn(sheet, controls);
  for (const fn of hookHandlers.get("getHeaderControlsDocumentSheetV2") ?? []) fn(sheet, controls);
  assert.equal(controls.length, 2);

  // TokenHUD suppressed on hidden/secret tokens for non-GM, shown on visible token
  const makeHudHtml = () => {
    const root = document.createElement("div");
    const col = document.createElement("div");
    col.className = "col right";
    root.append(col);
    return root;
  };
  const hiddenHudEl = makeHudHtml();
  for (const fn of hookHandlers.get("renderTokenHUD") ?? []) {
    fn({document: {uuid: "Scene.s1.Token.tHidden", hidden: true}}, hiddenHudEl);
  }
  assert.equal(hiddenHudEl.querySelector("[data-rule-lens-hud]"), null);

  const visibleHudEl = makeHudHtml();
  for (const fn of hookHandlers.get("renderTokenHUD") ?? []) {
    fn({document: {uuid: "Scene.s1.Token.tVis", hidden: false}}, visibleHudEl);
  }
  assert.ok(visibleHudEl.querySelector("[data-rule-lens-hud]"));

  // V13 SceneControlButtons adds button tool under controls.tokens.tools
  const sceneControls = {tokens: {tools: {}}};
  for (const fn of hookHandlers.get("getSceneControlButtons") ?? []) fn(sceneControls);
  assert.ok(sceneControls.tokens.tools["rule-lens"]);
  assert.equal(sceneControls.tokens.tools["rule-lens"].button, true);
});
