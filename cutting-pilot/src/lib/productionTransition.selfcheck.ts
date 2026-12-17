// src/lib/productionTransition.selfcheck.ts
// Self-check for the transition-block helpers (mold-01). Pure; returns a pass/fail report.
import {
  TRANSITION_NOTE_MAX, parseTransitionFlag, parseTransitionNote, parseTransitionUsable, splitBlocks, withTransitions,
} from "./productionTransition";

export function runProductionTransitionSelfCheck() {
  const results: { name: string; pass: boolean; detail?: string }[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });

  check("flag true / 1", parseTransitionFlag(true) === true && parseTransitionFlag(1) === true);
  check("flag false / 0 / missing", [false, 0, null, undefined].every((v) => parseTransitionFlag(v) === false));
  check("flag garbage", parseTransitionFlag("yes") === undefined);
  check("usable true / false", parseTransitionUsable(true) === 1 && parseTransitionUsable(0) === 0);
  check("usable undecided", parseTransitionUsable(null) === null && parseTransitionUsable("") === null);
  check("usable garbage", parseTransitionUsable("maybe") === undefined && parseTransitionUsable(2) === undefined);
  check("note trimmed, blank is null", parseTransitionNote(" a ") === "a" && parseTransitionNote("  ") === null);
  check(
    "note limit",
    parseTransitionNote("x".repeat(TRANSITION_NOTE_MAX))?.length === TRANSITION_NOTE_MAX &&
      parseTransitionNote("x".repeat(TRANSITION_NOTE_MAX + 1)) === undefined
  );
  check("count with none", withTransitions(52, 0, "transition") === "52");
  check("count with two", withTransitions(52, 2, "transition") === "52 + 2 transition");

  const s = splitBlocks([
    { transition: 1, block_weight_lbs: 900 },
    { transition: 1, block_weight_lbs: null },
    { transition: 0, block_weight_lbs: 10 },
    { block_weight_lbs: 20 },
  ]);
  check("split: good, transitions, good pounds only", s.good.length === 2 && s.transitions === 2 && s.lbs === 30);

  return { pass: results.every((r) => r.pass), results };
}
