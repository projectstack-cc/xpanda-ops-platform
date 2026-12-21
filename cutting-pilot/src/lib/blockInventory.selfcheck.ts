// src/lib/blockInventory.selfcheck.ts — inv-02
// Dev self-check for the pure parts of blockInventory.ts. Not part of the build path.
import { canUndo, isDeductBoard, matchStatus, UNDO_WINDOW_MS } from "./blockInventory";

interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export function runBlockInventorySelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const eq = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: got === want, detail: `got ${String(got)}, want ${String(want)}` });

  const rc = { id: "b1", block_type: "1.0 RC" };
  const used = { created_at: "2026-12-21 15:14:00", operator_name: "Ana" };

  eq("no block -> not_found", matchStatus(null, "1.0 RC", null), "not_found");
  eq("same type, unused -> matched", matchStatus(rc, "1.0 RC", null), "matched");
  eq("other type -> type_mismatch", matchStatus(rc, "1.5 V", null), "type_mismatch");
  eq("other type wins over used", matchStatus(rc, "1.5 V", used), "type_mismatch");
  eq("same type, used -> already_used", matchStatus(rc, "1.0 RC", used), "already_used");
  eq("sheet with no type vs a pick -> type_mismatch", matchStatus({ id: "b2", block_type: null }, "1.0 RC", null), "type_mismatch");

  eq("board cc", isDeductBoard("cc"), true);
  eq("board main", isDeductBoard("main"), true);
  eq("board blue", isDeductBoard("blue"), true);
  eq("board hc refused", isDeductBoard("hc"), false);
  eq("board junk refused", isDeductBoard(1), false);

  const made = "2026-12-21 15:00:00";
  const t0 = Date.parse("2026-12-21T15:00:00Z");
  const row = { operator_id: "u1", created_at: made, voided_at: null };
  const op = { id: "u1", isManager: false };
  eq("own, 1 min -> undo", canUndo(row, op, t0 + 60_000), true);
  eq("own, exactly 15 min -> undo", canUndo(row, op, t0 + UNDO_WINDOW_MS), true);
  eq("own, 15 min + 1 s -> no", canUndo(row, op, t0 + UNDO_WINDOW_MS + 1000), false);
  eq("someone else's -> no", canUndo(row, { id: "u2", isManager: false }, t0 + 60_000), false);
  eq("manager, 3 h -> undo", canUndo(row, { id: "m1", isManager: true }, t0 + 3 * 3_600_000), true);
  eq("already undone -> no", canUndo({ ...row, voided_at: made }, { id: "m1", isManager: true }, t0), false);
  eq("ms timestamp parses", canUndo({ ...row, created_at: "2026-12-21 15:00:00.250" }, op, t0 + 60_000), true);

  return { pass: results.every((r) => r.pass), results };
}
