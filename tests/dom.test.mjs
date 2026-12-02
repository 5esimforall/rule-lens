import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  buildDisableOnlyDialogContent,
  escapeHtml,
  inferEffectDisabledState,
  isEffectsPanelDialog,
  sanitizeEffectsPanelDialog,
  sanitizeEffectsPanelSettings
} from "../module/scripts/dom.mjs";

function createDialogFixture({
  title = "Delete or Disable Effect",
  prompt = "Delete or disable Bless?",
  disableLabel = "Disable",
  disableIcon = "fas fa-close",
  buttonsAsArray = false,
  extraButton = null
} = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <dialog open class="application dialog">
      <header class="window-header"><h1 class="window-title"></h1></header>
      <section class="window-content">
        <form class="dialog-form standard-form">
          <div class="dialog-content standard-form"><p></p></div>
          <footer class="form-footer">
            <button type="submit" data-action="delete" autofocus><i class="fa-solid fa-trash"></i><span>Delete</span></button>
            <button type="submit" data-action="disable"><i class="${disableIcon}"></i><span>${disableLabel}</span></button>
            ${extraButton ?? ""}
          </footer>
        </form>
      </section>
    </dialog>
  </body></html>`);
  const element = dom.window.document.querySelector("dialog");
  element.querySelector(".window-title").textContent = title;
  element.querySelector(".dialog-content p").textContent = prompt;

  const calls = [];
  const deleteConfig = { action: "delete", label: "Delete", callback: () => calls.push("delete") };
  const disableConfig = { action: "disable", label: disableLabel, callback: () => calls.push("disable") };
  const app = {
    title,
    element,
    options: {
      window: { title },
      buttons: buttonsAsArray ? [deleteConfig, disableConfig] : { delete: deleteConfig, disable: disableConfig },
      actions: { delete: () => {}, disable: () => {} }
    }
  };
  return { dom, element, app, calls };
}

test("escapeHtml and buildDisableOnlyDialogContent neutralize HTML injection", () => {
  assert.equal(escapeHtml(`<img src=x onerror="alert(1)"> & 'test'`), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;test&#39;");
  const html = buildDisableOnlyDialogContent({
    promptText: `Disable <script>bad()</script>?`,
    hintText: "Delete on sheet"
  });
  assert.match(html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(html, /class="rule-lens-dialog-hint"/);
});

test("isEffectsPanelDialog matches dfreds dialog and rejects sheet confirm/multi-button dialogs", () => {
  const dfredsByTitle = createDialogFixture({ title: "Delete or Disable Effect" });
  assert.equal(
    isEffectsPanelDialog(dfredsByTitle.app, dfredsByTitle.element, {
      pendingContext: null,
      expectedTitle: "Delete or Disable Effect",
      now: 5000
    }),
    true
  );

  const dfredsByPending = createDialogFixture({ title: "Custom Localized Title" });
  assert.equal(
    isEffectsPanelDialog(dfredsByPending.app, dfredsByPending.element, {
      pendingContext: { effectId: "e1", effectName: "Bless", disabled: false, openedAt: 4500 },
      expectedTitle: "Other Title",
      now: 5000
    }),
    true
  );

  // Sheet confirm dialog uses yes/no buttons, never delete/disable
  const domConfirm = new JSDOM(`<!doctype html><html><body>
    <dialog class="dialog">
      <header class="window-header"><h1 class="window-title">Delete Active Effect</h1></header>
      <form><div class="dialog-content"><p>Are you sure?</p></div>
      <footer class="form-footer">
        <button type="submit" data-action="yes">Yes</button>
        <button type="submit" data-action="no">No</button>
      </footer></form>
    </dialog>
  </body></html>`);
  const confirmEl = domConfirm.window.document.querySelector("dialog");
  assert.equal(
    isEffectsPanelDialog(
      { options: { window: { title: "Delete Active Effect" }, buttons: { yes: {}, no: {} } } },
      confirmEl,
      {
        pendingContext: { effectId: "e1", effectName: "Bless", disabled: false, openedAt: 4900 },
        expectedTitle: "Delete or Disable Effect",
        now: 5000
      }
    ),
    false
  );

  // Extra button fails exact 2-button signature check
  const threeButtons = createDialogFixture({
    extraButton: `<button type="submit" data-action="cancel">Cancel</button>`
  });
  threeButtons.app.options.buttons.cancel = { action: "cancel" };
  assert.equal(
    isEffectsPanelDialog(threeButtons.app, threeButtons.element, {
      pendingContext: { effectId: "e1", effectName: "Bless", disabled: false, openedAt: 4900 },
      expectedTitle: "Delete or Disable Effect",
      now: 5000
    }),
    false
  );
});

test("sanitizeEffectsPanelDialog hides delete safely, preserves DialogV2._onSubmit, updates labels, and is idempotent", () => {
  const { dom, element, app, calls } = createDialogFixture({
    disableLabel: "Disable",
    disableIcon: "fas fa-close"
  });

  const labels = {
    disableTitle: "禁用效果",
    enableTitle: "启用效果",
    disablePrompt: "是否禁用 <img onerror=alert(1)>？",
    enablePrompt: "是否启用 <img onerror=alert(1)>？",
    deleteHint: "如需彻底删除该效果，请前往角色卡取消或删除。",
    enableLabel: "Enable"
  };

  const pendingContext = {
    effectId: "eff1",
    effectName: "<img onerror=alert(1)>",
    disabled: false,
    openedAt: 1000
  };

  const applied = sanitizeEffectsPanelDialog(app, element, { pendingContext, labels });
  assert.equal(applied, true);

  const deleteBtn = element.querySelector('button[data-action="delete"]');
  const disableBtn = element.querySelector('button[data-action="disable"]');

  assert.equal(deleteBtn.hidden, true);
  assert.equal(deleteBtn.disabled, true);
  assert.equal(deleteBtn.type, "button");
  assert.equal(deleteBtn.tabIndex, -1);
  assert.equal(deleteBtn.hasAttribute("autofocus"), false);
  assert.equal(deleteBtn.getAttribute("aria-hidden"), "true");
  assert.equal(deleteBtn.classList.contains("rule-lens-hidden-action"), true);

  assert.equal(disableBtn.hasAttribute("autofocus"), true);
  assert.equal(disableBtn.classList.contains("rule-lens-primary-action"), true);
  assert.equal(dom.window.document.activeElement, disableBtn);

  assert.equal(app.options.buttons.delete, undefined);
  assert.equal(app.options.actions.delete, undefined);
  assert.equal(app.options.buttons.disable.default, true);

  assert.equal(element.querySelector(".window-title").textContent, "禁用效果");
  assert.equal(element.querySelector(".dialog-content p:not(.rule-lens-dialog-hint)").textContent, "是否禁用 <img onerror=alert(1)>？");
  assert.equal(element.querySelector(".dialog-content img"), null);
  assert.equal(element.querySelector(".rule-lens-dialog-hint").textContent, "如需彻底删除该效果，请前往角色卡取消或删除。");

  // Simulate Foundry V13 DialogV2._onSubmit loop over Object.keys(app.options.buttons)
  for (const action of Object.keys(app.options.buttons)) {
    const btn = element.querySelector(`button[data-action="${action}"]`);
    assert.ok(btn, `Button for action ${action} must still exist`);
    btn.disabled = true;
  }
  app.options.buttons.disable?.callback?.();
  assert.deepEqual(calls, ["disable"]);

  // Idempotent second pass does not duplicate hint paragraph
  assert.equal(sanitizeEffectsPanelDialog(app, element, { pendingContext, labels }), true);
  assert.equal(element.querySelectorAll(".rule-lens-dialog-hint").length, 1);
  assert.equal(isEffectsPanelDialog(app, element, { pendingContext: null, expectedTitle: "禁用效果" }), true);
});

test("sanitizeEffectsPanelDialog handles already-disabled effects and array buttons", () => {
  const { element, app } = createDialogFixture({
    disableLabel: "Enable",
    disableIcon: "fas fa-check",
    buttonsAsArray: true
  });

  assert.equal(inferEffectDisabledState(element, null, "Enable"), true);

  sanitizeEffectsPanelDialog(app, element, {
    pendingContext: { effectId: "e2", effectName: "Haste", disabled: true, openedAt: 100 },
    labels: {
      disableTitle: "Disable Effect",
      enableTitle: "Enable Effect",
      disablePrompt: "Disable Haste?",
      enablePrompt: "Enable Haste?",
      deleteHint: "Delete on character sheet.",
      enableLabel: "Enable"
    }
  });

  assert.equal(element.querySelector(".window-title").textContent, "Enable Effect");
  assert.equal(element.querySelector(".dialog-content p:not(.rule-lens-dialog-hint)").textContent, "Enable Haste?");
  assert.deepEqual(app.options.buttons.map(b => b.action), ["disable"]);
  assert.equal(app.options.buttons[0].default, true);
});

test("sanitizeEffectsPanelSettings hides delete option, coerces delete selection/resets, and inserts note once", () => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <section class="category" data-category="dfreds-effects-panel">
      <div class="form-group">
        <select name="dfreds-effects-panel.passiveEffectsRightClickBehavior">
          <option value="dialog">Dialog</option>
          <option value="delete">Delete</option>
          <option value="disable" selected>Disable</option>
        </select>
      </div>
      <div class="form-group">
        <select name="dfreds-effects-panel.temporaryEffectsRightClickBehavior">
          <option value="dialog" selected>Dialog</option>
          <option value="delete">Delete</option>
          <option value="disable">Disable</option>
        </select>
      </div>
      <div class="form-group">
        <select name="dfreds-effects-panel.passiveEffectsShiftRightClickBehavior">
          <option value="dialog">Dialog</option>
          <option value="delete">Delete</option>
          <option value="disable" selected>Disable</option>
        </select>
      </div>
      <div class="form-group">
        <select name="dfreds-effects-panel.temporaryEffectsShiftRightClickBehavior">
          <option value="dialog">Dialog</option>
          <option value="delete" selected>Delete</option>
          <option value="disable">Disable</option>
        </select>
      </div>
    </section>
  </body></html>`);
  const root = dom.window.document.body;

  const updated = sanitizeEffectsPanelSettings(root, {
    fallbackBehavior: "disable",
    noticeText: "Restricted note"
  });
  assert.equal(updated, 4);

  const shiftTemp = root.querySelector('select[name="dfreds-effects-panel.temporaryEffectsShiftRightClickBehavior"]');
  assert.equal(shiftTemp.value, "disable");
  const deleteOpt = shiftTemp.querySelector('option[value="delete"]');
  assert.equal(deleteOpt.hidden, true);
  assert.equal(deleteOpt.disabled, true);

  // Simulate SettingsConfig Reset Defaults changing value back to "delete" and dispatching change
  shiftTemp.value = "delete";
  shiftTemp.dispatchEvent(new dom.window.Event("change"));
  assert.equal(shiftTemp.value, "disable");

  // Re-run sanitization is idempotent
  assert.equal(
    sanitizeEffectsPanelSettings(root, { fallbackBehavior: "disable", noticeText: "Restricted note" }),
    4
  );
  assert.equal(root.querySelectorAll(".rule-lens-settings-note").length, 1);
});
