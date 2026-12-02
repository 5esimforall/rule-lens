/**
 * Foundry V13 configuration augmentations for Rule Lens.
 * Core Foundry globals and types are provided by `fvtt-types`.
 * Kept outside module/ so release archives remain zero-build native ESM.
 */

import type { DirectDeleteAction, RuleLensApi } from "./api.d.ts";

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    "rule-lens": {
      api?: RuleLensApi;
    };
    "dfreds-effects-panel": {
      effectsPanel?: {
        refresh?: () => void;
        element?: HTMLElement | null;
      };
    };
  }

  interface SettingConfig {
    "rule-lens.restrictPlayerPanelDelete": boolean;
    "rule-lens.directDeleteAction": DirectDeleteAction;
    "dfreds-effects-panel.allowRightClick": string;
    "dfreds-effects-panel.allowRightClickingItemEffects": boolean;
    "dfreds-effects-panel.passiveEffectsRightClickBehavior": string;
    "dfreds-effects-panel.temporaryEffectsRightClickBehavior": string;
    "dfreds-effects-panel.passiveEffectsShiftRightClickBehavior": string;
    "dfreds-effects-panel.temporaryEffectsShiftRightClickBehavior": string;
  }
}
