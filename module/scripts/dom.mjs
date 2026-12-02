// @ts-check

/**
 * Pure DOM manipulation helpers for sanitizing dfreds-effects-panel dialogs
 * and client behavior selectors in SettingsConfig without breaking DialogV2.
 */

import {
  EFFECTS_PANEL_BEHAVIOR,
  EFFECTS_PANEL_BEHAVIOR_SETTING_KEYS,
  EFFECTS_PANEL_MODULE_ID
} from "./constants.mjs";
import { isFreshPendingContext } from "./policy.mjs";

/** @typedef {import('../../types/api.d.ts').DialogSanitizeLabels} DialogSanitizeLabels */
/** @typedef {import('../../types/api.d.ts').PendingEffectsPanelContext} PendingEffectsPanelContext */

/**
 * Escape plain text for safe insertion into HTML markup.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Build safe HTML content for Rule Lens's disable-only replacement dialog.
 *
 * @param {{ promptText: string; hintText: string }} copy
 * @returns {string}
 */
export function buildDisableOnlyDialogContent({ promptText, hintText }) {
  return `<p>${escapeHtml(promptText)}</p><p class="rule-lens-dialog-hint">${escapeHtml(hintText)}</p>`;
}

/**
 * Extract configured button action names from a DialogV2 instance or its rendered DOM.
 *
 * @param {any} app
 * @param {HTMLElement} element
 * @returns {string[]}
 */
function readConfiguredButtonActions(app, element) {
  const buttons = app?.options?.buttons;
  if (Array.isArray(buttons)) {
    return buttons.map(button => String(button?.action ?? "")).filter(Boolean);
  }
  if (buttons && typeof buttons === "object") {
    return Object.keys(buttons);
  }
  return Array.from(element.querySelectorAll("footer.form-footer button[data-action]"))
    .map(button => button.getAttribute("data-action") ?? "")
    .filter(Boolean);
}

/**
 * Read the visible or configured title of a DialogV2 instance.
 *
 * @param {any} app
 * @param {HTMLElement} element
 * @returns {string}
 */
function readDialogTitle(app, element) {
  const optionTitle = app?.options?.window?.title;
  if (typeof optionTitle === "string" && optionTitle.trim()) return optionTitle.trim();
  if (typeof app?.title === "string" && app.title.trim()) return app.title.trim();
  const titleEl = element?.querySelector?.(".window-title");
  return titleEl?.textContent?.trim() ?? "";
}

/**
 * Identify whether a rendered DialogV2 instance is dfreds-effects-panel's
 * "Delete or Disable Effect" prompt.
 *
 * @param {any} app
 * @param {HTMLElement | null | undefined} element
 * @param {{
 *   pendingContext?: PendingEffectsPanelContext | null;
 *   expectedTitle?: string;
 *   now?: number;
 * }} [options]
 * @returns {boolean}
 */
export function isEffectsPanelDialog(app, element, options = {}) {
  if (!element || typeof element.querySelector !== "function") return false;
  const disableBtn = element.querySelector('button[data-action="disable"]');
  if (!disableBtn) return false;

  const isAlreadyManaged = element.dataset?.ruleLensManaged === "true";
  const deleteBtn = element.querySelector('button[data-action="delete"]');
  if (!deleteBtn && !isAlreadyManaged) return false;

  if (!isAlreadyManaged) {
    const actions = readConfiguredButtonActions(app, element);
    if (actions.length !== 2 || !actions.includes("delete") || !actions.includes("disable")) {
      return false;
    }
  }

  const { pendingContext = null, expectedTitle = "", now = Date.now() } = options;
  if (isFreshPendingContext(pendingContext, now)) return true;

  const title = readDialogTitle(app, element);
  const normalizedExpected = String(expectedTitle ?? "").trim();
  return Boolean(normalizedExpected && title === normalizedExpected);
}

/**
 * Infer whether the target effect is currently disabled from pending context or button DOM.
 *
 * @param {HTMLElement} element
 * @param {PendingEffectsPanelContext | null | undefined} pendingContext
 * @param {string} enableLabel
 * @returns {boolean}
 */
export function inferEffectDisabledState(element, pendingContext, enableLabel) {
  if (pendingContext && typeof pendingContext.disabled === "boolean") {
    return pendingContext.disabled;
  }
  const disableBtn = element.querySelector('button[data-action="disable"]');
  if (!disableBtn) return false;
  if (disableBtn.querySelector("i.fa-check")) return true;
  const normalizedEnable = String(enableLabel ?? "").trim();
  const buttonText = disableBtn.textContent?.trim() ?? "";
  return Boolean(normalizedEnable && buttonText === normalizedEnable);
}

/**
 * Hide and neutralize the delete action inside dfreds-effects-panel's DialogV2
 * while preserving Foundry V13's `DialogV2._onSubmit` DOM expectations.
 *
 * @param {any} app
 * @param {HTMLElement | null | undefined} element
 * @param {{
 *   pendingContext?: PendingEffectsPanelContext | null;
 *   labels: DialogSanitizeLabels;
 * }} params
 * @returns {boolean}
 */
export function sanitizeEffectsPanelDialog(app, element, { pendingContext = null, labels }) {
  if (!element || typeof element.querySelector !== "function") return false;
  const disableBtn = /** @type {HTMLButtonElement | null} */ (
    element.querySelector('button[data-action="disable"]')
  );
  if (!disableBtn) return false;

  const deleteBtn = /** @type {HTMLButtonElement | null} */ (
    element.querySelector('button[data-action="delete"]')
  );
  if (deleteBtn) {
    deleteBtn.hidden = true;
    deleteBtn.disabled = true;
    deleteBtn.type = "button";
    deleteBtn.tabIndex = -1;
    deleteBtn.removeAttribute("autofocus");
    deleteBtn.setAttribute("aria-hidden", "true");
    deleteBtn.classList.add("rule-lens-hidden-action");
    deleteBtn.dataset.ruleLensHidden = "delete";
  }

  if (app?.options) {
    if (Array.isArray(app.options.buttons)) {
      app.options.buttons = app.options.buttons
        .filter((/** @type {any} */ button) => button?.action !== "delete")
        .map((/** @type {any} */ button) => (button?.action === "disable" ? { ...button, default: true } : button));
    } else if (app.options.buttons && typeof app.options.buttons === "object") {
      delete app.options.buttons.delete;
      if (app.options.buttons.disable && typeof app.options.buttons.disable === "object") {
        app.options.buttons.disable.default = true;
      }
    }
    if (app.options.actions && typeof app.options.actions === "object") {
      delete app.options.actions.delete;
    }
  }

  disableBtn.setAttribute("autofocus", "");
  disableBtn.tabIndex = 0;
  disableBtn.classList.add("rule-lens-primary-action");
  if (typeof disableBtn.focus === "function") {
    disableBtn.focus();
  }

  const isDisabled = inferEffectDisabledState(element, pendingContext, labels.enableLabel);
  const nextTitle = isDisabled ? labels.enableTitle : labels.disableTitle;

  const titleEl = element.querySelector(".window-title");
  if (titleEl) titleEl.textContent = nextTitle;
  if (app?.options?.window && typeof app.options.window === "object") {
    app.options.window.title = nextTitle;
  }

  const contentEl = element.querySelector(".dialog-content");
  if (contentEl) {
    if (pendingContext?.effectName) {
      const promptEl = Array.from(contentEl.querySelectorAll("p")).find(
        p => !p.classList.contains("rule-lens-dialog-hint")
      );
      if (promptEl) {
        promptEl.textContent = isDisabled ? labels.enablePrompt : labels.disablePrompt;
      }
    }
    let hintEl = contentEl.querySelector("p.rule-lens-dialog-hint");
    if (!hintEl && element.ownerDocument) {
      hintEl = element.ownerDocument.createElement("p");
      hintEl.className = "rule-lens-dialog-hint";
      contentEl.appendChild(hintEl);
    }
    if (hintEl) {
      hintEl.textContent = labels.deleteHint;
    }
  }

  element.classList.add("rule-lens-managed-dialog");
  element.dataset.ruleLensManaged = "true";
  return true;
}

/**
 * Remove/hide the "delete" choice from dfreds-effects-panel's client right-click
 * behavior selectors in SettingsConfig and coerce any reset/selected "delete" value.
 *
 * @param {HTMLElement | null | undefined} element
 * @param {{ fallbackBehavior: "dialog" | "disable"; noticeText: string }} options
 * @returns {number} Number of sanitized `<select>` elements.
 */
export function sanitizeEffectsPanelSettings(element, { fallbackBehavior, noticeText }) {
  if (!element || typeof element.querySelector !== "function") return 0;

  let count = 0;
  /** @type {Element | null} */
  let firstFormGroup = null;

  for (const key of EFFECTS_PANEL_BEHAVIOR_SETTING_KEYS) {
    const select = /** @type {HTMLSelectElement | null} */ (
      element.querySelector(`select[name="${EFFECTS_PANEL_MODULE_ID}.${key}"]`)
    );
    if (!select) continue;
    count += 1;
    if (!firstFormGroup) {
      firstFormGroup = select.closest(".form-group");
    }

    if (select.value === EFFECTS_PANEL_BEHAVIOR.DELETE) {
      select.value = fallbackBehavior;
    }

    const deleteOption = /** @type {HTMLOptionElement | null} */ (
      select.querySelector(`option[value="${EFFECTS_PANEL_BEHAVIOR.DELETE}"]`)
    );
    if (deleteOption) {
      deleteOption.hidden = true;
      deleteOption.disabled = true;
      deleteOption.dataset.ruleLensHidden = EFFECTS_PANEL_BEHAVIOR.DELETE;
    }

    if (select.dataset.ruleLensGuarded !== "true") {
      select.dataset.ruleLensGuarded = "true";
      select.addEventListener("change", () => {
        if (select.value === EFFECTS_PANEL_BEHAVIOR.DELETE) {
          select.value = fallbackBehavior;
        }
      });
    }
  }

  if (count > 0 && noticeText && firstFormGroup?.parentElement && element.ownerDocument) {
    const container = firstFormGroup.parentElement;
    if (!container.querySelector(".rule-lens-settings-note")) {
      const note = element.ownerDocument.createElement("p");
      note.className = "rule-lens-settings-note";
      note.textContent = noticeText;
      container.insertBefore(note, firstFormGroup);
    }
  }

  return count;
}
