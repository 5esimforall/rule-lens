import test from "node:test";
import assert from "node:assert/strict";
import {explainTarget} from "../module/scripts/explain.mjs";
import {explainCanvasVisibility, explainOwnership} from "../module/scripts/visibility.mjs";

const gm = {id: "gm1", name: "GM", isGM: true, isBanned: false, role: 4};
const banned = {id: "ban1", name: "Banned", isGM: false, isBanned: true, role: 1};
const player1 = {id: "p1", name: "Alice", isGM: false, isBanned: false, role: 1};
const trusted = {id: "p2", name: "Bob", isGM: false, isBanned: false, role: 2};

test("explainOwnership follows exact Foundry 13.351 priority chain and embedded delegations", () => {
  const actor = {
    documentName: "Actor",
    uuid: "Actor.a1",
    name: "Hero",
    ownership: {default: 1, p1: 3}
  };
  const embeddedItem = {
    documentName: "Item",
    uuid: "Actor.a1.Item.i1",
    name: "Sword",
    parent: actor,
    ownership: {default: 0} // Ignored when embedded on parent Actor
  };
  const embeddedEffect = {
    documentName: "ActiveEffect",
    uuid: "Actor.a1.ActiveEffect.e1",
    name: "Bless",
    parent: actor
  };
  const tokenDoc = {
    documentName: "Token",
    uuid: "Scene.s1.Token.t1",
    name: "Hero Token",
    actor
  };
  const combatant = {
    documentName: "Combatant",
    uuid: "Combat.c1.Combatant.cb1",
    name: "Hero Combatant",
    actor
  };
  const journalPage = {
    documentName: "JournalEntryPage",
    uuid: "JournalEntry.j1.JournalEntryPage.jp1",
    name: "Lore Page",
    ownership: {default: -1},
    parent: {
      documentName: "JournalEntry",
      uuid: "JournalEntry.j1",
      name: "Campaign Log",
      ownership: {default: 0, p2: 2}
    }
  };
  const noteDoc = {
    documentName: "Note",
    uuid: "Scene.s1.Note.n1",
    name: "Lore Pin",
    page: journalPage
  };

  const ownActor = explainOwnership(actor, [gm, banned, player1, trusted]);
  assert.deepEqual(
    ownActor.map(e => [e.userId, e.effectiveLevel, e.source]),
    [
      ["gm1", 3, "gmBypass"],
      ["ban1", 0, "banned"],
      ["p1", 3, "userExplicit"],
      ["p2", 1, "docDefault"]
    ]
  );

  assert.equal(explainOwnership(embeddedItem, [player1])[0].source, "parentInherit");
  assert.equal(explainOwnership(embeddedItem, [player1])[0].effectiveLevel, 3);
  assert.equal(explainOwnership(embeddedEffect, [trusted])[0].source, "parentInherit");
  assert.equal(explainOwnership(embeddedEffect, [trusted])[0].effectiveLevel, 1);
  assert.equal(explainOwnership(tokenDoc, [player1])[0].source, "parentInherit");
  assert.equal(explainOwnership(combatant, [player1])[0].effectiveLevel, 3);
  assert.equal(explainOwnership(noteDoc, [trusted])[0].effectiveLevel, 2);
  assert.equal(explainOwnership(noteDoc, [trusted])[0].source, "parentInherit");

  // Compendium role + JournalEntry LIMITED -> OBSERVER upgrade
  const pack = {ownership: {PLAYER: "LIMITED", TRUSTED: "OBSERVER"}};
  const compActor = {documentName: "Actor", uuid: "Compendium.w.p.Actor.1", pack: "w.p", compendium: pack};
  const compJournal = {documentName: "JournalEntry", uuid: "Compendium.w.p.JournalEntry.1", pack: "w.p", compendium: pack};

  assert.equal(explainOwnership(compActor, [player1])[0].source, "compendiumRole");
  assert.equal(explainOwnership(compActor, [player1])[0].effectiveLevel, 1);
  assert.equal(explainOwnership(compJournal, [player1])[0].effectiveLevel, 2);
  assert.ok(explainOwnership(compJournal, [player1])[0].factors.some(f => f.includes("LIMITED->OBSERVER")));
});

test("explainTarget attaches folderNote staticBatchOnly when doc is inside a folder", async () => {
  const actorInFolder = {
    documentName: "Actor",
    uuid: "Actor.f1",
    name: "Folder Actor",
    folder: {id: "fold1", name: "NPCs"},
    ownership: {default: 1}
  };

  const res = await explainTarget(
    {type: "visibility", uuid: "Actor.f1"},
    {
      viewer: player1,
      users: [gm, player1],
      resolveUuid: async () => actorInFolder
    }
  );
  assert.equal(res.kind, "visibility");
  assert.equal(res.folderNote, "staticBatchOnly");
  assert.equal(res.canvas, null);
});

test("explainCanvasVisibility handles sceneNotViewed, Token short-circuits, lighting, and detection modes", () => {
  const scene = {id: "s1", tokenVision: true, grid: {size: 100, distance: 5}};
  const otherScene = {id: "s2", tokenVision: true};

  const offSceneToken = {documentName: "Token", uuid: "Scene.s2.Token.t0", parent: otherScene};
  assert.deepEqual(
    explainCanvasVisibility(offSceneToken, [player1], player1, {canvas: {ready: true, scene}}),
    {status: "sceneNotViewed"}
  );

  // Target token on active scene
  const targetDoc = {
    id: "target",
    documentName: "Token",
    uuid: "Scene.s1.Token.target",
    name: "Goblin",
    parent: scene,
    x: 400,
    y: 0,
    width: 1,
    height: 1,
    hidden: false,
    statuses: new Set(),
    sight: {enabled: false},
    ownership: {default: 0}
  };

  // Hidden token blocks non-GM immediately
  const hiddenDoc = {...targetDoc, hidden: true};
  assert.equal(
    explainCanvasVisibility(hiddenDoc, [player1], player1, {canvas: {ready: true, scene, visibility: {tokenVision: true}}})[0].decisiveFactor,
    "hiddenFromNonGM"
  );

  // tokenVision disabled makes visible immediately
  assert.equal(
    explainCanvasVisibility(targetDoc, [player1], player1, {canvas: {ready: true, scene, visibility: {tokenVision: false}}})[0].decisiveFactor,
    "tokenVisionDisabled"
  );

  // Controlled / own vision exact short-circuit
  const controlledPlaceable = {document: targetDoc, controlled: true, vision: {active: false}, scene};
  const selfControlled = explainCanvasVisibility(controlledPlaceable, [player1], player1, {
    canvas: {ready: true, scene, visibility: {tokenVision: true}, effects: {visionSources: [], lightSources: []}}
  })[0];
  assert.equal(selfControlled.visible, true);
  assert.equal(selfControlled.fidelity, "exact");
  assert.equal(selfControlled.decisiveFactor, "controlledOrOwnVision");

  // Live basicSight hit vs wall collision block
  const observerDoc = {
    id: "obs",
    name: "Ranger",
    hidden: false,
    sight: {enabled: true, angle: 360},
    ownership: {default: 0, p1: 2},
    statuses: new Set(),
    detectionModes: [
      {id: "basicSight", enabled: true, range: 60},
      {id: "lightPerception", enabled: true, range: Infinity},
      {id: "seeInvisibility", enabled: true, range: 30},
      {id: "feelTremor", enabled: true, range: 30}
    ]
  };
  const liveVisionSource = {
    active: true,
    isBlinded: false,
    x: 50,
    y: 50,
    origin: {x: 50, y: 50},
    data: {x: 50, y: 50, angle: 360, rotation: 0, externalRadius: 0},
    object: {id: "obs", document: observerDoc},
    los: {contains: (px, py) => px === 450 && py === 50}
  };

  const liveCanvas = {
    ready: true,
    scene,
    dimensions: {size: 100, distance: 5},
    visibility: {tokenVision: true},
    tokens: {placeables: [{document: observerDoc, hasSight: true, center: {x: 50, y: 50}}]},
    effects: {
      visionSources: [liveVisionSource],
      lightSources: [],
      testInsideLight: () => false
    }
  };

  const basicHit = explainCanvasVisibility(targetDoc, [player1], player1, {
    canvas: liveCanvas,
    sightBackend: {testCollision: () => false}
  })[0];
  assert.equal(basicHit.visible, true);
  assert.equal(basicHit.decisiveFactor, "basicSight");
  assert.equal(basicHit.fidelity, "exact");

  // Invisible target -> basicSight fails, seeInvisibility succeeds within range (30ft = 600px, dist=400px)
  const invisibleTarget = {...targetDoc, statuses: new Set(["invisible"])};
  const seeInvisHit = explainCanvasVisibility(invisibleTarget, [player1], player1, {
    canvas: liveCanvas,
    sightBackend: {testCollision: () => false}
  })[0];
  assert.equal(seeInvisHit.visible, true);
  assert.equal(seeInvisHit.decisiveFactor, "detectionMode:seeInvisibility");

  // Wall blocks sight -> seeInvisibility blocked, feelTremor bypasses walls!
  const wallBlockedTremorHit = explainCanvasVisibility(invisibleTarget, [player1], player1, {
    canvas: {
      ...liveCanvas,
      effects: {
        visionSources: [{...liveVisionSource, los: {contains: () => false}}],
        lightSources: []
      }
    },
    sightBackend: {testCollision: () => true}
  })[0];
  assert.equal(wallBlockedTremorHit.visible, true);
  assert.equal(wallBlockedTremorHit.decisiveFactor, "detectionMode:feelTremor");

  // Flying invisible target behind wall -> feelTremor fails -> blockedOrOutOfRange
  const flyingInvisible = {...invisibleTarget, statuses: new Set(["invisible", "fly"])};
  const blockedAll = explainCanvasVisibility(flyingInvisible, [player1], player1, {
    canvas: {
      ...liveCanvas,
      effects: {
        visionSources: [{...liveVisionSource, los: {contains: () => false}}],
        lightSources: []
      }
    },
    sightBackend: {testCollision: () => true}
  })[0];
  assert.equal(blockedAll.visible, false);
  assert.equal(blockedAll.decisiveFactor, "blockedOrOutOfRange");

  // GM simulating player1 (estimated fidelity + remoteSelectionNotSynced note)
  const gmEstimated = explainCanvasVisibility(targetDoc, [player1], gm, {
    canvas: liveCanvas,
    sightBackend: {testCollision: () => false}
  })[0];
  assert.equal(gmEstimated.fidelity, "estimated");
  assert.equal(gmEstimated.visible, true);
  assert.equal(gmEstimated.decisiveFactor, "basicSight");
  assert.deepEqual(gmEstimated.observerTokens, ["Ranger"]);
  assert.ok(gmEstimated.steps.includes("estimationNote:remoteSelectionNotSynced"));

  // lightSourceVision short-circuit when vision-granting light illuminates target
  const lightCanvas = {
    ...liveCanvas,
    effects: {
      visionSources: [{...liveVisionSource, los: {contains: () => false}}],
      lightSources: [{id: "torch", active: true, data: {vision: true}, testVisibility: () => true}]
    }
  };
  const lightHit = explainCanvasVisibility(targetDoc, [player1], player1, {canvas: lightCanvas})[0];
  assert.equal(lightHit.visible, true);
  assert.equal(lightHit.decisiveFactor, "lightSourceVision");
});

test("explainCanvasVisibility evaluates Tile, Drawing, MeasuredTemplate, Note, DoorControl, and Region", () => {
  const scene = {id: "s1", tokenVision: true, grid: {size: 100, distance: 5}};
  const obsDoc = {
    id: "obs",
    name: "Scout",
    hidden: false,
    sight: {enabled: true, angle: 360},
    ownership: {p1: 2},
    detectionModes: [{id: "basicSight", enabled: true, range: 60}]
  };
  const canvas = {
    ready: true,
    scene,
    dimensions: {size: 100, distance: 5},
    visibility: {tokenVision: true},
    regions: {active: false},
    effects: {
      visionSources: [{
        active: true,
        x: 0,
        y: 0,
        origin: {x: 0, y: 0},
        data: {x: 0, y: 0, angle: 360},
        object: {id: "obs", document: obsDoc}
      }],
      lightSources: []
    }
  };

  // Tile
  assert.equal(explainCanvasVisibility({documentName: "Tile", parent: scene, hidden: true}, [player1, gm], gm, {canvas})[0].visible, false);
  assert.equal(explainCanvasVisibility({documentName: "Tile", parent: scene, hidden: true}, [player1, gm], gm, {canvas})[1].visible, true);

  // Drawing / MeasuredTemplate author bypass
  const hiddenDrawing = {documentName: "Drawing", parent: scene, hidden: true, author: {id: "p1"}};
  assert.equal(explainCanvasVisibility(hiddenDrawing, [player1], player1, {canvas})[0].decisiveFactor, "authorBypass");
  assert.equal(explainCanvasVisibility(hiddenDrawing, [trusted], gm, {canvas})[0].visible, false);

  const tpl = {documentName: "MeasuredTemplate", parent: scene, hidden: false};
  assert.equal(explainCanvasVisibility(tpl, [player1], player1, {canvas})[0].decisiveFactor, "notHidden");

  // Note (global vs limited ownership)
  const limitedJournal = {ownership: {default: 1}};
  const globalNote = {documentName: "Note", parent: scene, entry: limitedJournal, global: true, x: 9999, y: 9999};
  assert.equal(explainCanvasVisibility(globalNote, [player1], player1, {canvas})[0].decisiveFactor, "globalMapNote");

  const deniedNote = {documentName: "Note", parent: scene, entry: {ownership: {default: 0}}, global: true};
  assert.equal(explainCanvasVisibility(deniedNote, [player1], player1, {canvas})[0].decisiveFactor, "lacksLimitedOwnership");

  // DoorControl / Wall with door > 0
  const secretWall = {documentName: "Wall", parent: scene, door: 2, c: [100, 0, 100, 100]};
  assert.equal(explainCanvasVisibility(secretWall, [player1], player1, {canvas})[0].decisiveFactor, "secretDoor");

  const regularDoor = {documentName: "Wall", parent: scene, door: 1, c: [100, 0, 100, 100]};
  assert.equal(
    explainCanvasVisibility(regularDoor, [player1], player1, {canvas, sightBackend: {testCollision: () => false}})[0].decisiveFactor,
    "basicSight"
  );

  // Region visibility modes (0=LAYER, 1=GAMEMASTER, 2=ALWAYS)
  assert.equal(explainCanvasVisibility({documentName: "Region", parent: scene, visibility: 2}, [player1], player1, {canvas})[0].visible, true);
  assert.equal(explainCanvasVisibility({documentName: "Region", parent: scene, visibility: 1}, [player1], player1, {canvas})[0].visible, false);
  assert.equal(explainCanvasVisibility({documentName: "Region", parent: scene, visibility: 0}, [player1], player1, {canvas})[0].decisiveFactor, "regionLayerInactive");
});
