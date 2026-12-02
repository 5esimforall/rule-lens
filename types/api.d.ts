export type DirectDeleteAction = "disable" | "dialog" | "block";

export type EffectsPanelBehavior = "dialog" | "delete" | "disable";

export interface PendingEffectsPanelContext {
  effectId: string;
  effectName: string;
  disabled: boolean;
  openedAt: number;
}

export type PanelInteractionDecision =
  | {
      kind: "passthrough";
      reason: "roleBelowThreshold" | "itemEffectsDisallowed" | "nonDeleteBehavior";
    }
  | { kind: "guardDialog" }
  | { kind: "interceptToggleDisable" }
  | { kind: "interceptOpenDialog" }
  | { kind: "interceptBlockOnly" };

export interface DialogSanitizeLabels {
  disableTitle: string;
  enableTitle: string;
  disablePrompt: string;
  enablePrompt: string;
  deleteHint: string;
  enableLabel: string;
}

export interface RuleLensPolicyState {
  active: boolean;
  effectsPanelActive: boolean;
  restrictPlayerPanelDelete: boolean;
  directDeleteAction: DirectDeleteAction;
  isRestrictedUser: boolean;
}

export interface RuleLensApi {
  getPolicyState(): RuleLensPolicyState;
}
