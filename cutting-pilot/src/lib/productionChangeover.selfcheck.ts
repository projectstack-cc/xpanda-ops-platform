// src/lib/productionChangeover.selfcheck.ts
// Self-check for the changeover checklist helpers (chk-01). Pure; returns a pass/fail report.
import {
  CHANGEOVER_ITEMS, changeoverRequired, expansionChange, expansionDecision, expansionKey, expansionLabel, heightValue,
  itemsComplete, moldHeight, moldingDecision, parseBlockSize, requiredItems, sizeChanged,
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

  // chk-02: compare with the last row made, not the last sheet opened. The lookups pass the sheet of
  // the last block / batch made (an empty sheet has none, so it can never be `last`).
  const kinds = (c: { kind: string }[]) => c.map((x) => x.kind).join(",");
  // Mold ran 1.0 RC; an empty 1.5 V sheet was opened and left; the real 1.5 V sheet's first block asks.
  check(
    "molding: empty sheet can't hide a change",
    kinds(moldingDecision({ sheetHasBlocks: false, sheetType: "1.5 V", last: { block_type: "1.0 RC", block_size: "199x50x48" }, size: "199x50x48" })) === "molding_type"
  );
  // Mold ran 1.0 RC; an empty 1.5 V sheet, then a 1.0 RC sheet: nothing changed.
  check(
    "molding: empty sheet can't invent a change",
    moldingDecision({ sheetHasBlocks: false, sheetType: "1.0 RC", last: { block_type: "1.0 RC", block_size: "199x50x48" }, size: "199x50x48" }).length === 0
  );
  check("molding: no earlier block → none", moldingDecision({ sheetHasBlocks: false, sheetType: "1.5 V", last: null, size: "199x50x58" }).length === 0);
  check(
    "molding: type only on the first block",
    moldingDecision({ sheetHasBlocks: true, sheetType: "1.5 V", last: { block_type: "1.0 RC", block_size: "199x50x58" }, size: "199x50x58" }).length === 0
  );
  check(
    "molding: type + size from the same block",
    kinds(moldingDecision({ sheetHasBlocks: false, sheetType: "1.5 V", last: { block_type: "1.0 RC", block_size: "199x50x48" }, size: "199x50x58" })) === "molding_type,molding_size"
  );
  const sz = moldingDecision({ sheetHasBlocks: true, sheetType: "1.5 V", last: { block_type: "1.5 V", block_size: "199x50x58" }, size: "199x50x65" });
  check("molding: size check unchanged (58 → 65 mid-sheet)", kinds(sz) === "molding_size" && sz[0].from === "58" && sz[0].to === "65");
  check(
    "molding: blank size still nothing",
    moldingDecision({ sheetHasBlocks: true, sheetType: "1.5 V", last: { block_type: "1.5 V", block_size: "199x50x58" }, size: "" }).length === 0
  );
  const k10 = expansionKey("BASF", "BF295", 1);
  const k15 = expansionKey("BASF", "BF295", 1.5);
  check("expansion: empty sheet can't hide a change", kinds(expansionDecision({ sheetHasBatches: false, lastKey: k10, sheetKey: k15 })) === "expansion");
  check("expansion: empty sheet can't invent a change", expansionDecision({ sheetHasBatches: false, lastKey: k10, sheetKey: k10 }).length === 0);
  check("expansion: no earlier batch → none", expansionDecision({ sheetHasBatches: false, lastKey: null, sheetKey: k15 }).length === 0);
  check("expansion: first batch only", expansionDecision({ sheetHasBatches: true, lastKey: k10, sheetKey: k15 }).length === 0);

  // chk-03: new sizes are saved as 199x50x<height>.
  const saves = ["58", "199x50x58", "199 x 50 x 58", "199X50X58 in", " 199×50×58 ", "058", "58 in", '58"'];
  check("size: height or 199x50 forms save as 199x50x58", saves.every((v) => parseBlockSize(v) === "199x50x58"),
    saves.map((v) => `${v}=${parseBlockSize(v)}`).join(" "));
  check("size: decimals", parseBlockSize("48.5") === "199x50x48.5" && parseBlockSize("199x50x48.25") === "199x50x48.25");
  check("size: trailing zeros dropped", parseBlockSize("58.0") === "199x50x58" && parseBlockSize("58.50") === "199x50x58.5");
  const bad = ["58x50x199", "200x50x58", "199x48x58", "abc", "0", "0.00", "-5", "58.123", "", "199x50", "199x50x58x2"];
  check("size: anything else refused", bad.every((v) => parseBlockSize(v) === null),
    bad.filter((v) => parseBlockSize(v) !== null).join(","));
  check("size: not text", parseBlockSize(58) === null && parseBlockSize(null) === null);
  check("size: saved form keeps its height", moldHeight(parseBlockSize("199 x 50 x 65")) === 65);

  return { pass: results.every((x) => x.pass), results };
}
