// src/lib/productionChangeover.selfcheck.ts
// Self-check for the changeover checklist helpers (chk-01). Pure; returns a pass/fail report.
import {
  CHANGEOVER_ITEMS, changeoverRequired, expansionChange, expansionKey, expansionLabel, heightValue, itemsComplete,
  moldHeight, requiredItems, sizeChanged,
} from "./productionChangeover";

export function runProductionChangeoverSelfCheck() {
  const results: { name: string; pass: boolean; detail?: string }[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  check("height: last number", moldHeight("199x50x48") === 48 && moldHeight("199x50x58") === 58 && moldHeight("199 x 50 x 65") === 65);
  check("height: decimal", moldHeight("199x50x48.5") === 48.5);
  check("height: blank / none", moldHeight("") === null && moldHeight(null) === null && moldHeight("tall") === null);
  check("height value falls back to the text", heightValue("199x50x58") === "58" && heightValue("custom") === "custom");

  check("size: same height is no change", !sizeChanged("199x50x48", "199x50x48") && !sizeChanged("199x50x48", "199 x 50 x 48"));
  check("size: 58 → 65 is a change", sizeChanged("199x50x58", "199x50x65"));
  check("size: blank either side is no change", !sizeChanged("", "199x50x58") && !sizeChanged("199x50x58", null));

  check("items: expansion", same(CHANGEOVER_ITEMS.expansion, ["recipe", "new_silo"]));
  check("items: type", same(requiredItems(["molding_type"]), ["silo", "mold_height", "recipe"]));
  check("items: size", same(requiredItems(["molding_size"]), ["mold_height"]));
  check("merge: type + size has the height once", same(requiredItems(["molding_type", "molding_size"]), ["silo", "mold_height", "recipe"]));
  check("merge: size first still once", requiredItems(["molding_size", "molding_type"]).length === 3);

  const req = requiredItems(["molding_type", "molding_size"]);
  check("complete: any order", itemsComplete(req, ["recipe", "silo", "mold_height"]));
  check("complete: missing one", !itemsComplete(req, ["recipe", "silo"]));
  check("complete: extra key", !itemsComplete(req, ["recipe", "silo", "mold_height", "new_silo"]));
  check("complete: repeated key", !itemsComplete(req, ["recipe", "silo", "silo"]));
  check("complete: not an array", !itemsComplete(req, "recipe,silo,mold_height") && !itemsComplete(req, undefined));
  check("complete: non-string", !itemsComplete(["recipe"], [1]));

  check("expansion key normalises density", expansionKey("BASF", "BF295", "1.00") === expansionKey("BASF", "BF295", 1));
  check("expansion key differs on density", expansionKey("BASF", "BF295", 1) !== expansionKey("BASF", "BF295", 1.25));
  check("expansion label", expansionLabel("BASF|BF295|1") === "BF295 1.0" && expansionLabel("BASF|BF295|1.25", true) === "BASF BF295 1.25");
  check("expansion change, same supplier", expansionChange("BASF|BF295|1", "BASF|BF295|1.25") === "BF295 1.0 → BF295 1.25");
  check("expansion change, new supplier", expansionChange("BASF|BF295|1", "Sun|S1|1") === "BASF BF295 1.0 → Sun S1 1.0");

  const r = changeoverRequired([
    { kind: "molding_type", from: "1.0 RC", to: "1.5 V" },
    { kind: "molding_size", from: "48", to: "58" },
  ]);
  check(
    "409 body",
    r.error === "changeover_required" && same(r.kinds, ["molding_type", "molding_size"]) &&
      r.from.molding_type === "1.0 RC" && r.to.molding_size === "58" && r.items.length === 3
  );

  return { pass: results.every((x) => x.pass), results };
}
