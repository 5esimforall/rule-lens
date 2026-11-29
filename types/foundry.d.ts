/**
 * Minimal Foundry configuration augmentations for Rule Lens.
 * Core Foundry globals and types are provided by `fvtt-types`.
 */

import type { RuleLensApi } from "./api.d.ts";

declare module "fvtt-types/configuration" {
  interface ModuleConfig {
    "rule-lens": {
      api?: RuleLensApi;
    };
    "sidebar-layout": {
      api?: {
        registerAction?: (action: {
          id: string;
          label: string;
          icon: string;
          onClick: () => void;
        }) => void;
      };
    };
    truesight: {
      api?: {
        catalog?: {
          getStatus?: () => { status?: string } | null | undefined;
          getMember?: (uuid: string) => {
            uuid?: string | null;
            key?: string | null;
            status: string;
            kind?: string | null;
            rules?: unknown;
            names?: string[];
            evidence?: { identifier?: string | null } | null;
          } | null;
        };
      };
    };
  }
}
