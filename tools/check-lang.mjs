import {readFileSync, readdirSync} from "node:fs";
import {
  ACCESS_REASONS,
  ACTIVE_EFFECT_MODE_LABELS,
  CANVAS_FACTOR_KEYS,
  EFFECT_ANOMALY_KINDS,
  EFFECT_ENTRY_STATUSES,
  OWNERSHIP_LEVEL_LABELS,
  OWNERSHIP_SOURCES,
  ROLL_NODE_KINDS,
  TABS
} from "../module/scripts/constants.mjs";

const root = new URL("../", import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const scripts = new URL("module/scripts/", root);

const DYNAMIC = {
  "RULELENS.Tab.": TABS,
  "RULELENS.AccessReason.": ACCESS_REASONS,
  "RULELENS.Anomaly.": EFFECT_ANOMALY_KINDS,
  "RULELENS.EffectStatus.": EFFECT_ENTRY_STATUSES,
  "RULELENS.Mode.": Object.values(ACTIVE_EFFECT_MODE_LABELS),
  "RULELENS.RollNode.": ROLL_NODE_KINDS,
  "RULELENS.OwnershipLevel.": Object.values(OWNERSHIP_LEVEL_LABELS),
  "RULELENS.OwnershipSource.": OWNERSHIP_SOURCES,
  "RULELENS.Factor.": CANVAS_FACTOR_KEYS
};

const keys = new Set(["RULELENS.Factor.detectionMode"]);
for (const file of readdirSync(scripts).filter(file => file.endsWith(".mjs"))) {
  const source = readFileSync(new URL(file, scripts), "utf8");
  for (const [key] of source.matchAll(/\bRULELENS\.[A-Za-z0-9_.]+/g)) {
    if (!key.endsWith(".")) keys.add(key);
    else if (DYNAMIC[key]) for (const value of DYNAMIC[key]) keys.add(`${key}${value}`);
    else {
      console.error(`Unregistered dynamic key prefix: ${key}`);
      process.exitCode = 1;
    }
  }
}

const en = read("module/lang/en.json");
const cn = read("module/lang/cn.json");
const issues = {
  "Missing en": [...keys].filter(key => !Object.hasOwn(en, key)),
  "Missing cn": [...keys].filter(key => !Object.hasOwn(cn, key)),
  "Unused": Object.keys(en).filter(key => !keys.has(key)),
  enOnly: Object.keys(en).filter(key => !Object.hasOwn(cn, key)),
  cnOnly: Object.keys(cn).filter(key => !Object.hasOwn(en, key))
};
for (const [kind, list] of Object.entries(issues)) {
  if (!list.length) continue;
  console.error(`${kind} keys: ${list.join(", ")}`);
  process.exitCode = 1;
}
if (!process.exitCode) {
  console.log(`Localization OK: ${keys.size} used keys, ${Object.keys(en).length} en / ${Object.keys(cn).length} cn entries`);
}
