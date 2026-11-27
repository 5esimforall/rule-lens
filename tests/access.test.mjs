import test from "node:test";
import assert from "node:assert/strict";
import {checkAccess} from "../module/scripts/access.mjs";

function makeActor(levelsByUser, defaultLevel = 0) {
  const ownership = {default: defaultLevel, ...levelsByUser};
  return {
    documentName: "Actor",
    uuid: "Actor.a1",
    name: "Secret Guard",
    ownership,
    testUserPermission(user, perm) {
      if (user.isGM) return true;
      if (user.isBanned) return false;
      const thresholds = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};
      const lvl = ownership[user.id] ?? ownership.default ?? 0;
      return lvl >= (thresholds[perm] ?? 3);
    }
  };
}

const gm = {id: "gm1", isGM: true};
const player = {id: "p1", isGM: false};
const otherPlayer = {id: "p2", isGM: false};

test("effects and actorField gate enforces OBSERVER and distinguishes LIMITED vs NONE", () => {
  const noneActor = makeActor({}, 0);
  const limitedActor = makeActor({p1: 1}, 0);
  const observerActor = makeActor({p1: 2}, 0);

  assert.deepEqual(
    checkAccess({type: "effects", uuid: noneActor.uuid}, player, {doc: noneActor}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "actorField", uuid: limitedActor.uuid, path: "system.hp"}, player, {doc: limitedActor}),
    {allowed: false, level: "limited", reason: "requiresObserver"}
  );
  assert.deepEqual(
    checkAccess({type: "effects", uuid: observerActor.uuid}, player, {doc: observerActor}),
    {allowed: true}
  );
  assert.deepEqual(
    checkAccess({type: "effects", uuid: noneActor.uuid}, gm, {doc: noneActor}),
    {allowed: true}
  );
});

test("roll gate blocks invisible messages and conceals private/blind rolls", () => {
  assert.deepEqual(
    checkAccess({type: "roll", messageId: "m0"}, player, {message: null}),
    {allowed: false, reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "roll", messageId: "m1"}, player, {message: {visible: false, isContentVisible: false}}),
    {allowed: false, reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "roll", messageId: "m2"}, player, {message: {visible: true, isContentVisible: false}}),
    {allowed: false, reason: "concealed"}
  );
  assert.deepEqual(
    checkAccess({type: "roll", messageId: "m3"}, player, {message: {visible: true, isContentVisible: true}}),
    {allowed: true}
  );
});

test("visibility gate blocks non-GM cross-user or all-users queries and hidden/secret tokens", () => {
  const visibleToken = {
    documentName: "Token",
    uuid: "Scene.s1.Token.t1",
    hidden: false,
    isSecret: false,
    disposition: 1
  };
  const hiddenToken = {
    documentName: "Token",
    uuid: "Scene.s1.Token.t2",
    hidden: true,
    isSecret: false,
    disposition: 1
  };
  const secretToken = {
    documentName: "Token",
    uuid: "Scene.s1.Token.t3",
    hidden: false,
    isSecret: true,
    disposition: -2
  };

  assert.deepEqual(
    checkAccess({type: "visibility", uuid: visibleToken.uuid, userId: otherPlayer.id}, player, {doc: visibleToken, tokenDoc: visibleToken}),
    {allowed: false, reason: "gmOnly"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: visibleToken.uuid, userId: "*"}, player, {doc: visibleToken, tokenDoc: visibleToken}),
    {allowed: false, reason: "gmOnly"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: hiddenToken.uuid}, player, {doc: hiddenToken, tokenDoc: hiddenToken}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: secretToken.uuid}, player, {doc: secretToken, tokenDoc: secretToken}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: visibleToken.uuid}, player, {doc: visibleToken, tokenDoc: visibleToken}),
    {allowed: true}
  );

  // GM can inspect hidden tokens and compare all users
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: hiddenToken.uuid, userId: "*"}, gm, {doc: hiddenToken, tokenDoc: hiddenToken}),
    {allowed: true}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: secretToken.uuid, userId: player.id}, gm, {doc: secretToken, tokenDoc: secretToken}),
    {allowed: true}
  );
});

test("visibility gate rejects non-GM documents below LIMITED and concealed placeables", () => {
  const actorNone = makeActor({}, 0);
  const actorLimited = makeActor({p1: 1}, 0);
  const hiddenTile = {documentName: "Tile", uuid: "Scene.s1.Tile.tl1", hidden: true};
  const secretDoor = {documentName: "Wall", uuid: "Scene.s1.Wall.w1", door: 2};
  const gmRegion = {documentName: "Region", uuid: "Scene.s1.Region.r1", visibility: 1};

  assert.deepEqual(
    checkAccess({type: "visibility", uuid: actorNone.uuid}, player, {doc: actorNone}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: actorLimited.uuid}, player, {doc: actorLimited}),
    {allowed: true}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: hiddenTile.uuid}, player, {doc: hiddenTile}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: secretDoor.uuid}, player, {doc: secretDoor}),
    {allowed: false, level: "none", reason: "restricted"}
  );
  assert.deepEqual(
    checkAccess({type: "visibility", uuid: gmRegion.uuid}, player, {doc: gmRegion}),
    {allowed: false, level: "none", reason: "restricted"}
  );
});
