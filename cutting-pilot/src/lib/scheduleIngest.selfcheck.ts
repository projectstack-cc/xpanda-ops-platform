// src/lib/scheduleIngest.selfcheck.ts
// Guarded dev self-check for schedule-ingest.ts's invoice key parser (sched-r-01). Mirrors
// deliveryTime.selfcheck.ts's shape: a check()/results table, one exported run*SelfCheck()
// function. Not part of the production build path.
import { parseScheduleInvoice } from "./schedule-ingest";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runScheduleIngestSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const check = (name: string, pass: boolean, detail?: string) => results.push({ name, pass, detail });
  const eq = (name: string, got: unknown, want: unknown) =>
    check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

  // Replacement suffix stays on the key, normalized.
  eq("R with note", parseScheduleInvoice("INV 4639-R for replacement of RC for V"), "4639-R");
  eq("R spaced hyphen", parseScheduleInvoice("INV 4639 - R"), "4639-R");
  eq("r2 lowercase", parseScheduleInvoice("INV 4639-r2"), "4639-R2");

  // Numeric load suffixes still reduce to the base invoice.
  eq("-001 thru 003", parseScheduleInvoice("INV 4203-001 thru 003"), "4203");
  eq("-001 pull note", parseScheduleInvoice("INV 4331-001 - Tyler pull for BRAD WRIEDT"), "4331");

  // Ordinary text after a hyphen is not captured.
  eq("Delivery @", parseScheduleInvoice("INV 4644 - Delivery @ 7:00 am"), "4644");
  eq("Ready 9am", parseScheduleInvoice("INV 4650 - Ready 9am"), "4650");
  eq("-Rush", parseScheduleInvoice("INV 4650 -Rush"), "4650");

  // No INV → null.
  eq("null", parseScheduleInvoice(null), null);
  eq("empty", parseScheduleInvoice(""), null);
  eq("no INV", parseScheduleInvoice("Delivery @ 10 am"), null);

  return { pass: results.every((r) => r.pass), results };
}
