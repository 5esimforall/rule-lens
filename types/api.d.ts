export type RuleTargetRef =
  | { type: "effects"; uuid: string; path?: string | null }
  | { type: "actorField"; uuid: string; path?: string | null }
  | { type: "roll"; messageId: string; rollIndex?: number }
  | { type: "visibility"; uuid: string; userId?: string | null };

export type AccessMode = "full" | "limited" | "concealed" | "restricted" | "gmOnly";

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; level?: "limited" | "none"; reason: "requiresObserver" | "restricted" | "concealed" | "gmOnly" };

export type EffectAnomalyKind = "orphanedOrigin" | "dormant" | "expired" | "overrideConflict";

export type EffectEntryStatus = "applied" | "disabled" | "suppressed" | "overridden" | "customRuntime";

export type EstimationFidelity = "exact" | "estimated";

export type PerspectiveMode = "self" | "user";

export interface EffectChangeEntry {
  effectId: string;
  effectUuid: string;
  effectName: string;
  parentUuid: string;
  parentName: string;
  isTransferred: boolean;
  originUuid: string | null;
  originName: string | null;
  originStatus: "resolved" | "none" | "compendiumPending" | "orphaned";
  canonicalIdentity: Record<string, unknown> | null;
  mode: number;
  modeLabel: string;
  value: unknown;
  priority: number;
  orderIndex: number;
  status: EffectEntryStatus;
  statusReason: string | null;
}

export interface EffectKeyProvenance {
  key: string;
  sourceValue: unknown;
  finalValue: unknown;
  overrideValue: unknown;
  hasOverride: boolean;
  entries: EffectChangeEntry[];
}

export interface EffectAnomaly {
  type: EffectAnomalyKind;
  severity: "warning" | "error";
  effectId: string;
  effectUuid: string;
  effectName: string;
  key?: string;
  detail: string;
}

export interface EffectsExplanation {
  kind: "effects";
  uuid: string;
  documentName: string;
  name: string;
  focusPath: string | null;
  keys: EffectKeyProvenance[];
  anomalies: EffectAnomaly[];
}

export interface RollDieResult {
  index: number;
  value: number;
  label: string;
  active: boolean;
  discarded: boolean;
  rerolled: boolean;
  exploded: boolean;
  success: boolean;
  failure: boolean;
  count?: number;
}

export interface RollNode {
  kind: "dice" | "pool" | "parenthetical" | "function" | "numeric" | "operator" | "string";
  expression: string;
  formula?: string;
  flavor?: string | null;
  total?: number | null;
  denomination?: string;
  number?: number;
  faces?: number;
  modifiers?: string[];
  method?: string;
  results?: RollDieResult[];
  subRolls?: RollExplanation[];
  rolls?: RollExplanation[];
  roll?: RollExplanation;
  fn?: string;
}

export interface RollExplanation {
  kind: "roll";
  messageId: string;
  rollIndex: number;
  rollCount: number;
  formula: string;
  total: number | null;
  isDeterministic: boolean;
  rollOptions: Record<string, unknown>;
  flagScopes: string[];
  nodes: RollNode[];
}

export type OwnershipSource =
  | "gmBypass"
  | "banned"
  | "compendiumRole"
  | "userExplicit"
  | "docDefault"
  | "parentInherit"
  | "none";

export interface OwnershipEntry {
  userId: string;
  userName: string;
  role: number;
  effectiveLevel: number;
  levelLabel: string;
  source: OwnershipSource;
  factors: string[];
}

export interface CanvasVisibilityEntry {
  userId: string;
  visible: boolean;
  fidelity: EstimationFidelity;
  decisiveFactor: string;
  steps: string[];
  observerTokens: string[];
}

export interface VisibilityExplanation {
  kind: "visibility";
  uuid: string;
  documentName: string;
  name: string;
  perspective: PerspectiveMode;
  folderNote?: "staticBatchOnly";
  ownership: OwnershipEntry[];
  canvas: CanvasVisibilityEntry[] | { status: "sceneNotViewed" } | null;
}

export interface DeniedExplanation {
  kind: "denied";
  access: Exclude<AccessMode, "full">;
  reason: string;
}

export type RuleExplanation =
  | EffectsExplanation
  | RollExplanation
  | VisibilityExplanation
  | DeniedExplanation;

export interface RuleLensSnapshotEnvelope {
  schemaVersion: 1;
  producer: "rule-lens";
  moduleVersion: string;
  exportedAt: string;
  foundryVersion: string;
  systemId: string;
  worldId: string;
  userRole: string;
  data: RuleExplanation;
}

export interface RuleLensApi {
  open(target?: RuleTargetRef): Promise<unknown>;
  explain(target: RuleTargetRef): Promise<RuleExplanation> | RuleExplanation;
}
