import test from "node:test";
import assert from "node:assert/strict";
import {buildSnapshot, explainTarget, normalizeTarget} from "../module/scripts/explain.mjs";

test("normalizeTarget maps actorField to effects and normalizes defaults", () => {
  assert.deepEqual(
    normalizeTarget({type: "actorField", uuid: " Actor.a1 ", path: " system.hp "}),
    {type: "effects", uuid: "Actor.a1", path: "system.hp"}
  );
  assert.deepEqual(
    normalizeTarget({type: "effects", uuid: "Actor.a1"}),
    {type: "effects", uuid: "Actor.a1", path: null}
  );
  assert.deepEqual(
    normalizeTarget({type: "roll", messageId: "m1"}),
    {type: "roll", messageId: "m1", rollIndex: 0}
  );
  assert.deepEqual(
    normalizeTarget({type: "visibility", uuid: "Scene.s1.Token.t1"}),
    {type: "visibility", uuid: "Scene.s1.Token.t1", userId: null}
  );

  assert.equal(normalizeTarget(null), null);
  assert.equal(normalizeTarget({type: "unknown", uuid: "Actor.a1"}), null);
  assert.equal(normalizeTarget({type: "effects", uuid: ""}), null);
  assert.equal(normalizeTarget({type: "roll", messageId: " "}), null);
});

test("explainTarget enforces access gate before reading concealed roll payloads and never throws", async () => {
  let touchedRolls = false;
  let touchedFlags = false;
  const concealedMsg = {
    id: "m-secret",
    visible: true,
    isContentVisible: false,
    get rolls() {
      touchedRolls = true;
      return [{formula: "1d20", total: 20, terms: []}];
    },
    get flags() {
      touchedFlags = true;
      return {secretMod: {secret: 1}};
    }
  };

  const denied = await explainTarget(
    {type: "roll", messageId: "m-secret"},
    {viewer: {id: "p1", isGM: false}, resolveMessage: () => concealedMsg}
  );

  assert.deepEqual(denied, {kind: "denied", access: "concealed", reason: "concealed"});
  assert.equal(touchedRolls, false);
  assert.equal(touchedFlags, false);

  const invalid = await explainTarget({type: "bad"}, {viewer: {id: "p1", isGM: false}});
  assert.deepEqual(invalid, {kind: "denied", access: "restricted", reason: "invalidTarget"});

  const throwingResolve = await explainTarget(
    {type: "effects", uuid: "Actor.boom"},
    {
      viewer: {id: "p1", isGM: false},
      resolveUuid: async () => { throw new Error("boom"); }
    }
  );
  assert.deepEqual(throwingResolve, {kind: "denied", access: "restricted", reason: "invalidTarget"});
});

test("explainTarget maps actorField and buildSnapshot outputs schemaVersion 1 envelope without restricted plaintext", async () => {
  const actor = {
    id: "a1",
    uuid: "Actor.a1",
    documentName: "Actor",
    name: "Aria",
    ownership: {default: 0, p1: 2},
    _source: {system: {ac: 10}},
    system: {ac: 12},
    overrides: {system: {ac: 12}},
    effects: [
      {
        id: "e1",
        uuid: "Actor.a1.ActiveEffect.e1",
        name: "Ring",
        disabled: false,
        isSuppressed: false,
        origin: null,
        duration: {type: "none"},
        changes: [{key: "system.ac", mode: 2, value: "2"}]
      }
    ]
  };

  const exp = await explainTarget(
    {type: "actorField", uuid: "Actor.a1", path: "system.ac"},
    {
      viewer: {id: "p1", isGM: false, role: 1},
      resolveUuid: async () => actor
    }
  );
  assert.equal(exp.kind, "effects");
  assert.equal(exp.focusPath, "system.ac");

  const denied = await explainTarget(
    {type: "actorField", uuid: "Actor.a1", path: "system.ac"},
    {
      viewer: {id: "p2", isGM: false, role: 1},
      resolveUuid: async () => actor
    }
  );
  assert.deepEqual(denied, {kind: "denied", access: "restricted", reason: "restricted"});

  const snap = buildSnapshot(denied, {
    moduleVersion: "0.1.0",
    exportedAt: "2026-11-27T12:00:00.000Z",
    foundryVersion: "13.351",
    systemId: "dnd5e",
    worldId: "test-world",
    viewer: {id: "p2", isGM: false, role: 1}
  });
  assert.deepEqual(snap, {
    schemaVersion: 1,
    producer: "rule-lens",
    moduleVersion: "0.1.0",
    exportedAt: "2026-11-27T12:00:00.000Z",
    foundryVersion: "13.351",
    systemId: "dnd5e",
    worldId: "test-world",
    userRole: "PLAYER",
    data: {kind: "denied", access: "restricted", reason: "restricted"}
  });
  assert.doesNotMatch(JSON.stringify(snap), /Ring|Aria/);
});
