import test from "node:test";
import assert from "node:assert/strict";
import {
  isFreshPendingContext,
  isRestrictedUser,
  normalizeDirectDeleteAction,
  resolveBehaviorSettingKey,
  resolveRightClickDecision,
  resolveSettingsFallbackBehavior,
  shouldEnforcePolicy
} from "../module/scripts/policy.mjs";

test("isRestrictedUser restricts players/trusted and exempts GM/Assistant GM/null", () => {
  assert.equal(isRestrictedUser(null), false);
  assert.equal(isRestrictedUser(undefined), false);
  assert.equal(isRestrictedUser({ isGM: true }), false);
  assert.equal(isRestrictedUser({ isGM: false }), true);
  assert.equal(isRestrictedUser({}), true);
});

test("shouldEnforcePolicy enforces only when enabled, effectsPanelActive, and user is non-GM", () => {
  assert.equal(shouldEnforcePolicy({ user: { isGM: false }, enabled: true, effectsPanelActive: true }), true);
  assert.equal(shouldEnforcePolicy({ user: { isGM: true }, enabled: true, effectsPanelActive: true }), false);
  assert.equal(shouldEnforcePolicy({ user: { isGM: false }, enabled: false, effectsPanelActive: true }), false);
  assert.equal(shouldEnforcePolicy({ user: { isGM: false }, enabled: true, effectsPanelActive: false }), false);
  assert.equal(shouldEnforcePolicy({ user: null, enabled: true, effectsPanelActive: true }), false);
});

test("normalizeDirectDeleteAction accepts valid choices and falls back to disable", () => {
  assert.equal(normalizeDirectDeleteAction("disable"), "disable");
  assert.equal(normalizeDirectDeleteAction("dialog"), "dialog");
  assert.equal(normalizeDirectDeleteAction("block"), "block");
  assert.equal(normalizeDirectDeleteAction("delete"), "disable");
  assert.equal(normalizeDirectDeleteAction(null), "disable");
  assert.equal(normalizeDirectDeleteAction(undefined), "disable");
});

test("resolveBehaviorSettingKey matches all 4 dfreds-effects-panel right-click settings", () => {
  assert.equal(
    resolveBehaviorSettingKey({ isTemporary: true, isShift: false }),
    "temporaryEffectsRightClickBehavior"
  );
  assert.equal(
    resolveBehaviorSettingKey({ isTemporary: true, isShift: true }),
    "temporaryEffectsShiftRightClickBehavior"
  );
  assert.equal(
    resolveBehaviorSettingKey({ isTemporary: false, isShift: false }),
    "passiveEffectsRightClickBehavior"
  );
  assert.equal(
    resolveBehaviorSettingKey({ isTemporary: false, isShift: true }),
    "passiveEffectsShiftRightClickBehavior"
  );
});

test("resolveRightClickDecision handles thresholds, item effects, dialog, delete, and disable", () => {
  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 2,
      isItemEffect: false,
      allowRightClickingItemEffects: true,
      configuredBehavior: "delete",
      directDeleteAction: "disable"
    }),
    { kind: "passthrough", reason: "roleBelowThreshold" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 1,
      isItemEffect: true,
      allowRightClickingItemEffects: false,
      configuredBehavior: "delete",
      directDeleteAction: "disable"
    }),
    { kind: "passthrough", reason: "itemEffectsDisallowed" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 1,
      isItemEffect: true,
      allowRightClickingItemEffects: true,
      configuredBehavior: "dialog",
      directDeleteAction: "disable"
    }),
    { kind: "guardDialog" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 1,
      isItemEffect: false,
      allowRightClickingItemEffects: false,
      configuredBehavior: "delete",
      directDeleteAction: "disable"
    }),
    { kind: "interceptToggleDisable" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 2,
      allowRightClickRole: 1,
      isItemEffect: false,
      allowRightClickingItemEffects: false,
      configuredBehavior: "delete",
      directDeleteAction: "dialog"
    }),
    { kind: "interceptOpenDialog" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 1,
      isItemEffect: false,
      allowRightClickingItemEffects: false,
      configuredBehavior: "delete",
      directDeleteAction: "block"
    }),
    { kind: "interceptBlockOnly" }
  );

  assert.deepEqual(
    resolveRightClickDecision({
      userRole: 1,
      allowRightClickRole: 1,
      isItemEffect: false,
      allowRightClickingItemEffects: false,
      configuredBehavior: "disable",
      directDeleteAction: "block"
    }),
    { kind: "passthrough", reason: "nonDeleteBehavior" }
  );
});

test("isFreshPendingContext enforces TTL and rejects null, NaN, negative skew, or expired contexts", () => {
  assert.equal(isFreshPendingContext(null, 2000, 1500), false);
  assert.equal(isFreshPendingContext({ effectId: "a", effectName: "A", disabled: false, openedAt: Number.NaN }, 2000, 1500), false);
  assert.equal(isFreshPendingContext({ effectId: "a", effectName: "A", disabled: false, openedAt: 2001 }, 2000, 1500), false);
  assert.equal(isFreshPendingContext({ effectId: "a", effectName: "A", disabled: false, openedAt: 1000 }, 2000, 1500), true);
  assert.equal(isFreshPendingContext({ effectId: "a", effectName: "A", disabled: false, openedAt: 500 }, 2000, 1500), true);
  assert.equal(isFreshPendingContext({ effectId: "a", effectName: "A", disabled: false, openedAt: 499 }, 2000, 1500), false);
});

test("resolveSettingsFallbackBehavior maps dialog to dialog and everything else to disable", () => {
  assert.equal(resolveSettingsFallbackBehavior("dialog"), "dialog");
  assert.equal(resolveSettingsFallbackBehavior("disable"), "disable");
  assert.equal(resolveSettingsFallbackBehavior("block"), "disable");
  assert.equal(resolveSettingsFallbackBehavior(undefined), "disable");
});
