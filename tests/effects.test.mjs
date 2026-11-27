import test from "node:test";
import assert from "node:assert/strict";
import {explainEffects} from "../module/scripts/effects.mjs";

function makeActor() {
  const actor = {
    id: "actor1",
    uuid: "Actor.actor1",
    documentName: "Actor",
    name: "Valen",
    _source: {
      system: {
        attributes: {
          ac: {flat: 10, bonus: 0},
          speed: 30
        }
      }
    },
    system: {
      attributes: {
        ac: {flat: 18, bonus: 4},
        speed: 45
      }
    },
    overrides: {
      system: {
        attributes: {
          ac: {flat: 16, bonus: 4},
          speed: 45
        }
      }
    },
    effects: [],
    items: []
  };

  actor.effects = [
    {
      id: "ef-add-low",
      uuid: "Actor.actor1.ActiveEffect.ef-add-low",
      name: "Shield of Faith",
      parent: actor,
      disabled: false,
      isSuppressed: false,
      origin: "Compendium.dnd5e.spells.Item.shield",
      duration: {type: "none", remaining: null},
      changes: [
        {key: "system.attributes.ac.flat", mode: 2, value: "2"} // default priority 20
      ]
    },
    {
      id: "ef-override-1",
      uuid: "Actor.actor1.ActiveEffect.ef-override-1",
      name: "Mage Armor",
      parent: actor,
      disabled: false,
      isSuppressed: false,
      origin: "Item.missing-item",
      duration: {type: "seconds", remaining: 0},
      changes: [
        {key: "system.attributes.ac.flat", mode: 5, value: "13"} // default priority 50
      ]
    },
    {
      id: "ef-override-2",
      uuid: "Actor.actor1.ActiveEffect.ef-override-2",
      name: "Barkskin",
      parent: actor,
      disabled: false,
      isSuppressed: false,
      origin: "Item.local-origin",
      duration: {type: "none", remaining: null},
      changes: [
        {key: "system.attributes.ac.flat", mode: 5, value: "16", priority: 55}
      ]
    },
    {
      id: "ef-custom",
      uuid: "Actor.actor1.ActiveEffect.ef-custom",
      name: "System Stance",
      parent: actor,
      disabled: false,
      isSuppressed: false,
      origin: null,
      duration: {type: "none", remaining: null},
      changes: [
        {key: "system.attributes.ac.flat", mode: 0, value: "custom-ac"}
      ]
    },
    {
      id: "ef-disabled",
      uuid: "Actor.actor1.ActiveEffect.ef-disabled",
      name: "Disabled Haste",
      parent: actor,
      disabled: true,
      isSuppressed: false,
      origin: null,
      duration: {type: "none", remaining: null},
      changes: [
        {key: "system.attributes.speed", mode: 1, value: "2"}
      ]
    },
    {
      id: "ef-suppressed",
      uuid: "Actor.actor1.ActiveEffect.ef-suppressed",
      name: "Suppressed Armor Bonus",
      parent: actor,
      disabled: false,
      isSuppressed: true,
      origin: null,
      duration: {type: "none", remaining: null},
      changes: [
        {key: "system.attributes.ac.bonus", mode: 2, value: "1"}
      ]
    }
  ];

  const shieldItem = {
    id: "item1",
    uuid: "Actor.actor1.Item.item1",
    name: "Boots of Speed",
    effects: [
      {
        id: "ef-item-transfer",
        uuid: "Actor.actor1.Item.item1.ActiveEffect.ef-item-transfer",
        name: "Swift Stride",
        transfer: true,
        disabled: false,
        isSuppressed: false,
        origin: null,
        duration: {type: "none", remaining: null},
        changes: [
          {key: "system.attributes.speed", mode: 2, value: "15", priority: 5}
        ]
      },
      {
        id: "ef-item-nontransfer",
        uuid: "Actor.actor1.Item.item1.ActiveEffect.ef-item-nontransfer",
        name: "On-Hit Slow",
        transfer: false,
        disabled: false,
        isSuppressed: false,
        origin: null,
        duration: {type: "none", remaining: null},
        changes: [
          {key: "system.attributes.speed", mode: 5, value: "10"}
        ]
      }
    ]
  };
  actor.items = [shieldItem];
  return actor;
}

test("explainEffects merges transferred item effects, sorts by priority, and tracks overridden/custom/dormant statuses", async () => {
  const actor = makeActor();

  const localDocs = new Map([
    ["Item.local-origin", {name: "Barkskin Spell"}]
  ]);
  const compendiumDocs = new Map([
    ["Compendium.dnd5e.spells.Item.shield", {name: "Shield of Faith (SRD)"}]
  ]);

  const truesight = {
    active: true,
    api: {
      catalog: {
        getStatus: () => ({status: "ready"}),
        getMember: uuid => uuid === "Compendium.dnd5e.spells.Item.shield"
          ? {
            uuid,
            key: "spell:shield-of-faith",
            status: "member",
            kind: "spell",
            rules: "2024",
            names: ["Shield of Faith", "虔诚护盾"],
            evidence: {identifier: "shield-of-faith"}
          }
          : {uuid, key: null, status: "not-indexed"}
      }
    }
  };

  const result = await explainEffects(actor, {
    path: "system.attributes.ac.flat",
    legacyTransferral: false,
    resolveOriginSync: uuid => localDocs.get(uuid) ?? null,
    resolveOrigin: async uuid => localDocs.get(uuid) ?? compendiumDocs.get(uuid) ?? null,
    truesight
  });

  assert.equal(result.kind, "effects");
  assert.equal(result.focusPath, "system.attributes.ac.flat");
  assert.equal(result.keys[0].key, "system.attributes.ac.flat");

  const acFlat = result.keys.find(k => k.key === "system.attributes.ac.flat");
  assert.equal(acFlat.sourceValue, 10);
  assert.equal(acFlat.overrideValue, 16);
  assert.equal(acFlat.finalValue, 18);
  assert.equal(acFlat.hasOverride, true);

  // Sorted priorities: CUSTOM (0), ADD (20), OVERRIDE-1 (50), OVERRIDE-2 (55)
  assert.deepEqual(
    acFlat.entries.map(e => [e.effectId, e.priority, e.status]),
    [
      ["ef-custom", 0, "customRuntime"],
      ["ef-add-low", 20, "overridden"],
      ["ef-override-1", 50, "overridden"],
      ["ef-override-2", 55, "applied"]
    ]
  );
  assert.equal(acFlat.entries[1].statusReason, "overriddenBy:ef-override-2");
  assert.equal(acFlat.entries[2].statusReason, "overriddenBy:ef-override-2");

  // Compendium origin resolved asynchronously -> NOT orphaned, plus Truesight enrichment
  assert.equal(acFlat.entries[1].originStatus, "resolved");
  assert.equal(acFlat.entries[1].originName, "Shield of Faith (SRD)");
  assert.equal(acFlat.entries[1].canonicalIdentity?.key, "spell:shield-of-faith");
  assert.deepEqual(acFlat.entries[1].canonicalIdentity?.names, ["Shield of Faith", "虔诚护盾"]);

  // Transferred item effect included, non-transfer excluded
  const speed = result.keys.find(k => k.key === "system.attributes.speed");
  assert.deepEqual(speed.entries.map(e => e.effectId), ["ef-item-transfer", "ef-disabled"]);
  assert.equal(speed.entries[0].isTransferred, true);
  assert.equal(speed.entries[0].parentName, "Boots of Speed");
  assert.equal(speed.entries[0].status, "applied");
  assert.equal(speed.entries[1].status, "disabled");

  const acBonus = result.keys.find(k => k.key === "system.attributes.ac.bonus");
  assert.equal(acBonus.entries[0].status, "suppressed");

  // All 4 anomalies detected accurately
  const anomalyTypes = result.anomalies.map(a => `${a.type}:${a.effectId}:${a.key ?? ""}`).sort();
  assert.deepEqual(anomalyTypes, [
    "dormant:ef-disabled:",
    "dormant:ef-suppressed:",
    "expired:ef-override-1:",
    "orphanedOrigin:ef-override-1:",
    "overrideConflict:ef-override-2:system.attributes.ac.flat"
  ]);
});

test("explainEffects respects legacyTransferral and avoids false orphanedOrigin on deferred compendium links", async () => {
  const actor = makeActor();
  actor.effects = [
    {
      id: "ef-compendium",
      uuid: "Actor.actor1.ActiveEffect.ef-compendium",
      name: "Compendium Aura",
      disabled: false,
      isSuppressed: false,
      origin: "Compendium.dnd5e.items.Item.abc.ActiveEffect.123",
      duration: {type: "none", remaining: null},
      changes: [{key: "system.attributes.speed", mode: 2, value: "10"}]
    }
  ];

  const result = await explainEffects(actor, {
    legacyTransferral: true,
    asyncOrigin: false,
    resolveOriginSync: () => {
      throw new Error("embedded compendium cannot be sync resolved");
    }
  });

  const speed = result.keys.find(k => k.key === "system.attributes.speed");
  assert.equal(speed.entries.length, 1);
  assert.equal(speed.entries[0].originStatus, "compendiumPending");
  assert.equal(result.anomalies.some(a => a.type === "orphanedOrigin"), false);
});
