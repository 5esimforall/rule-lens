import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {url: "http://localhost/"});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.HTMLElement = dom.window.HTMLElement;
globalThis.Event = dom.window.Event;
globalThis.KeyboardEvent = dom.window.KeyboardEvent;
globalThis.MouseEvent = dom.window.MouseEvent;

class ApplicationV2 {
  static DEFAULT_OPTIONS = {position: {}};
  element = null;
  options = {};
  rendered = false;
  constructor(options = {}) {
    this.options = {...this.constructor.DEFAULT_OPTIONS, ...options};
  }
  async render() {
    if (!this.element) {
      const frame = document.createElement("div");
      frame.className = "application";
      const content = document.createElement("div");
      content.className = "window-content rule-lens-content";
      frame.append(content);
      this.element = frame;
      document.body.append(frame);
    }
    const content = this.element.querySelector(".window-content");
    const result = await this._renderHTML({}, {isFirstRender: !this.rendered});
    this._replaceHTML(result, content, {});
    this.rendered = true;
    await this._onRender({}, {});
    return this;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
  async _onRender() {}
  _onClose() {}
  async close() {
    this.rendered = false;
    this.element?.remove();
    this.element = null;
    this._onClose({});
    return this;
  }
}

const enTable = JSON.parse(readFileSync(new URL("../module/lang/en.json", import.meta.url), "utf8"));
const localize = key => enTable[key] ?? key;

globalThis.foundry = {
  applications: {api: {ApplicationV2}},
  utils: {
    getProperty(obj, path) {
      return path.split(".").reduce((acc, part) => acc?.[part], obj);
    },
    hasProperty(obj, path) {
      let cur = obj;
      for (const p of path.split(".")) {
        if (!cur || typeof cur !== "object" || !(p in cur)) return false;
        cur = cur[p];
      }
      return true;
    }
  }
};

globalThis.game = {
  version: "13.351",
  system: {id: "dnd5e"},
  world: {id: "test-world"},
  user: {id: "gm1", name: "GM", isGM: true, role: 4},
  users: [],
  modules: new Map(),
  i18n: {
    lang: "en",
    localize,
    format: (key, data = {}) => localize(key).replace(/\{(\w+)\}/g, (_, name) => String(data[name] ?? ""))
  }
};

const {RuleLensApp} = await import("../module/scripts/panel.mjs");

function makeFixtureEnv(isGM = true) {
  const gm = {id: "gm1", name: "GM", isGM: true, role: 4};
  const p1 = {id: "p1", name: "Alice", isGM: false, role: 1};
  const viewer = isGM ? gm : p1;

  const actor = {
    id: "a1",
    uuid: "Actor.a1",
    documentName: "Actor",
    name: "Aria",
    folder: {id: "f1"},
    ownership: {default: 0, p1: 2},
    _source: {system: {ac: 10, hp: 20}},
    system: {ac: 15, hp: 25},
    overrides: {system: {ac: 15}},
    effects: [
      {
        id: "ef1",
        uuid: "Actor.a1.ActiveEffect.ef1",
        name: "Disabled Shield",
        disabled: true,
        isSuppressed: false,
        origin: null,
        duration: {type: "none"},
        changes: [{key: "system.ac", mode: 5, value: "15"}]
      },
      {
        id: "ef2",
        uuid: "Actor.a1.ActiveEffect.ef2",
        name: "Bless",
        disabled: false,
        isSuppressed: false,
        origin: "Item.source1",
        duration: {type: "none"},
        changes: [
          {key: "system.ac", mode: 2, value: "2"},
          {key: "system.hp", mode: 0, value: "5"}
        ]
      }
    ]
  };

  const msg = {
    id: "msg1",
    visible: true,
    isContentVisible: true,
    flags: {"midi-qol": {id: 1}, dnd5e: {roll: {}}},
    rolls: [
      {
        formula: "1d20 + 3",
        total: 18,
        isDeterministic: false,
        options: {advantageMode: 0},
        terms: [
          {class: "Die", number: 1, faces: 20, expression: "1d20", total: 15, results: [{result: 15, active: true, success: true}]},
          {class: "OperatorTerm", operator: "+"},
          {class: "NumericTerm", number: 3}
        ]
      }
    ]
  };

  const tokenDoc = {
    id: "t1",
    uuid: "Scene.s1.Token.t1",
    documentName: "Token",
    name: "Aria Token",
    hidden: false,
    actor,
    parent: {id: "s1", tokenVision: true, grid: {size: 100, distance: 5}}
  };

  const docs = new Map([
    ["Actor.a1", actor],
    ["Scene.s1.Token.t1", tokenDoc],
    ["Item.source1", {name: "Scroll of Bless", sheet: {render: () => {}}}]
  ]);

  const snapshots = [];
  const peerCalls = [];

  const env = {
    viewer,
    users: [gm, p1],
    resolveUuid: async uuid => docs.get(uuid) ?? null,
    resolveMessage: id => (id === "msg1" ? msg : null),
    canvas: {ready: true, scene: tokenDoc.parent, visibility: {tokenVision: false}},
    onExportSnapshot: (envelope, filename) => snapshots.push({envelope, filename}),
    peers: {
      "chat-lens": {
        active: true,
        api: {
          focusMessage: id => peerCalls.push(["chat-lens:focus", id]),
          openDetails: id => peerCalls.push(["chat-lens:details", id])
        }
      },
      "event-trace": {
        active: true,
        api: {open: arg => peerCalls.push(["event-trace:open", arg])}
      },
      "runtime-monitor": {
        active: true,
        api: {open: arg => peerCalls.push(["runtime-monitor:open", arg])}
      }
    }
  };

  return {env, actor, msg, tokenDoc, snapshots, peerCalls};
}

test("RuleLensApp renders tabs, filters effects, navigates via private attributes, and is idempotent", async () => {
  const {env, snapshots, peerCalls} = makeFixtureEnv(true);
  const app = new RuleLensApp({env});
  await app.inspect({type: "effects", uuid: "Actor.a1"});

  // Private attributes used, zero data-action attributes on internal controls
  assert.equal(app.element.querySelectorAll("[data-action]").length, 0);
  assert.ok(app.element.querySelectorAll("[data-rule-lens-action]").length > 0);

  // Repeated render stays idempotent
  await app.render();
  assert.equal(app.element.querySelectorAll(".rl-header").length, 1);
  assert.equal(app.element.querySelectorAll('[role="tab"]').length, 3);

  // Key filter narrows keys, Escape clears query
  const input = app.element.querySelector('[data-rule-lens-role="key-filter"]');
  input.value = "system.hp";
  input.dispatchEvent(new Event("input", {bubbles: true}));
  assert.equal(app.element.querySelectorAll(".rl-key-card").length, 1);
  assert.equal(app.element.querySelector(".rl-key-name").textContent, "system.hp");

  const activeInput = app.element.querySelector('[data-rule-lens-role="key-filter"]');
  activeInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelectorAll(".rl-key-card").length, 2);

  // Anomalies filter hides non-anomalous entries
  app.element.querySelector('[data-rule-lens-filter="anomalies"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelectorAll(".rl-entry").length, 1);
  assert.match(app.element.querySelector(".rl-entry__name").textContent, /Disabled Shield/);

  // Peer jump buttons for event-trace and runtime-monitor (on CUSTOM mode)
  app.element.querySelector('[data-rule-lens-filter="all"]').click();
  await new Promise(r => setTimeout(r, 0));
  app.element.querySelector('[data-rule-lens-action="open-event-trace-doc"]').click();
  app.element.querySelector('[data-rule-lens-action="open-runtime-monitor-hook"]').click();
  assert.deepEqual(peerCalls, [
    ["event-trace:open", {uuid: "Actor.a1"}],
    ["runtime-monitor:open", {hookName: "applyActiveEffect"}]
  ]);

  // Export snapshot button triggers standardized envelope
  app.element.querySelector('[data-rule-lens-action="export-snapshot"]').click();
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].envelope.schemaVersion, 1);
  assert.equal(snapshots[0].envelope.producer, "rule-lens");
  assert.equal(snapshots[0].envelope.data.kind, "effects");

  // ArrowRight switches to Roll tab, ArrowRight switches to Visibility (auto-retargeting Actor.a1!)
  const effectsTab = app.element.querySelector('[data-rule-lens-tab="effects"]');
  effectsTab.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true}));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector('[data-rule-lens-tab="roll"]').getAttribute("aria-selected"), "true");

  app.element.querySelector('[data-rule-lens-tab="visibility"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector('[data-rule-lens-tab="visibility"]').getAttribute("aria-selected"), "true");
  assert.ok(app.element.querySelector(".rl-callout--info")); // Folder staticBatchOnly note

  // GM perspective switcher switches to all users (*)
  const select = app.element.querySelector('[data-rule-lens-role="perspective"]');
  assert.ok(select);
  select.value = "*";
  select.dispatchEvent(new Event("change", {bubbles: true}));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelectorAll("tbody tr").length, 2);

  await app.close();
});

test("RuleLensApp shows peer roll buttons when active, hides them when absent, and suppresses GM switcher for players", async () => {
  const {env, peerCalls} = makeFixtureEnv(true);
  const appWithPeers = new RuleLensApp({env});
  await appWithPeers.inspect({type: "roll", messageId: "msg1"});

  appWithPeers.element.querySelector('[data-rule-lens-action="chat-lens-focus"]').click();
  appWithPeers.element.querySelector('[data-rule-lens-action="chat-lens-details"]').click();
  appWithPeers.element.querySelector('[data-rule-lens-action="open-event-trace-msg"]').click();
  appWithPeers.element.querySelector('[data-rule-lens-module="midi-qol"]').click();
  assert.deepEqual(peerCalls, [
    ["chat-lens:focus", "msg1"],
    ["chat-lens:details", "msg1"],
    ["event-trace:open", {messageId: "msg1"}],
    ["runtime-monitor:open", {moduleId: "midi-qol"}]
  ]);
  await appWithPeers.close();

  // Absent peers hide jump buttons and render flagScopes as plain tags
  const {env: playerEnv} = makeFixtureEnv(false);
  playerEnv.peers = {"chat-lens": {active: false}, "event-trace": {active: false}, "runtime-monitor": {active: false}};
  const appNoPeers = new RuleLensApp({env: playerEnv});
  await appNoPeers.inspect({type: "roll", messageId: "msg1"});

  assert.equal(appNoPeers.element.querySelector('[data-rule-lens-action="chat-lens-focus"]'), null);
  assert.equal(appNoPeers.element.querySelector('[data-rule-lens-action="chat-lens-details"]'), null);
  assert.equal(appNoPeers.element.querySelector('[data-rule-lens-action="open-event-trace-msg"]'), null);
  assert.equal(appNoPeers.element.querySelector('[data-rule-lens-action="open-runtime-monitor-module"]'), null);
  assert.match(appNoPeers.element.textContent, /midi-qol/);

  // Non-GM player sees no perspective select on visibility tab
  await appNoPeers.inspect({type: "visibility", uuid: "Scene.s1.Token.t1"});
  assert.equal(appNoPeers.element.querySelector('[data-rule-lens-role="perspective"]'), null);
  assert.ok(appNoPeers.element.querySelector(".rl-badge--fidelity-exact"));
  await appNoPeers.close();
});

test("RuleLensApp debounced scheduleRefresh refreshes only while open and matching", async () => {
  const {env, actor} = makeFixtureEnv(true);
  const app = new RuleLensApp({env});
  await app.inspect({type: "effects", uuid: "Actor.a1"});

  actor.name = "Aria Updated";
  app.scheduleRefresh({uuid: "Actor.other"});
  await new Promise(r => setTimeout(r, 80));
  assert.equal(app.element.querySelector(".rl-summary__name").textContent, "Aria");

  app.scheduleRefresh({uuid: "Actor.a1"});
  await new Promise(r => setTimeout(r, 80));
  assert.equal(app.element.querySelector(".rl-summary__name").textContent, "Aria Updated");

  await app.close();
  actor.name = "Aria Closed";
  app.scheduleRefresh({uuid: "Actor.a1"});
  await new Promise(r => setTimeout(r, 80));
  assert.equal(app.rendered, false);
});

test("RuleLensApp preserves panel body scroll on same-view interactions and resets on tab/target switches", async () => {
  const {env} = makeFixtureEnv(true);
  const app = new RuleLensApp({env});
  await app.inspect({type: "effects", uuid: "Actor.a1"});

  const body1 = app.element.querySelector(".rl-body");
  assert.ok(body1);
  body1.scrollTop = 210;

  // Toggle sync (without default canvas token), refresh, filter switch, and live key-filter all preserve .rl-body.scrollTop
  app.element.querySelector('[data-rule-lens-action="toggle-sync"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 210);

  app.element.querySelector('[data-rule-lens-action="refresh"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 210);

  app.element.querySelector('[data-rule-lens-filter="anomalies"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 210);

  app.element.querySelector('[data-rule-lens-filter="all"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 210);

  const keyInput = app.element.querySelector('[data-rule-lens-role="key-filter"]');
  keyInput.value = "system.hp";
  keyInput.dispatchEvent(new Event("input", {bubbles: true}));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 210);

  // Switching tab or visibility perspective resets .rl-body.scrollTop to top
  app.element.querySelector('[data-rule-lens-tab="visibility"]').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 0);

  app.element.querySelector(".rl-body").scrollTop = 135;
  const select = app.element.querySelector('[data-rule-lens-role="perspective"]');
  assert.ok(select);
  select.value = "*";
  select.dispatchEvent(new Event("change", {bubbles: true}));
  await new Promise(r => setTimeout(r, 0));
  assert.equal(app.element.querySelector(".rl-body").scrollTop, 0);

  await app.close();
});
