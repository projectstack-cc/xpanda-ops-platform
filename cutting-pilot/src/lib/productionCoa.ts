// src/lib/productionCoa.ts
// Reads supplier Certificates of Analysis (bead). Pure — no pdf.js import, no DOM — so the self-check
// runs under tsx. One PDF page = one lot. Text comes out of Epsilyte files in scrambled order
// (labels and values are separate runs), so rows are rebuilt from x/y position, never reading order.
// Epsilyte weighs in POUNDS (2,203 lb = one 1,000 kg bag); Styropek in kg (800 kg bags).

export interface CoaTextItem { str: string; x: number; y: number }
export type CoaSupplier = "Epsilyte" | "Styropek";
export type CoaIssue =
  | "unreadable" | "no_lot" | "no_bead_type" | "no_delivery" | "no_weight" | "bags_not_whole";

export interface CoaLine {
  page: number;
  supplier: CoaSupplier | null;
  bead_type: string | null;
  lot_no: string | null;
  weight: number | null;
  weight_unit: "kg" | "lb" | null;
  bags: number | null;            // null unless the weight is a whole number of bags
  delivery_no: string | null;
  po_no: string | null;
  pentane_pct: number | null;
  moisture_pct: number | null;    // Epsilyte only
  issues: CoaIssue[];
}

// kg = what is stored on the lot as label_weight; lb = the per-bag figure on Epsilyte paperwork.
export const BAG_SIZE: Record<CoaSupplier, { kg: number; lb: number | null }> = {
  Epsilyte: { kg: 1000, lb: 2203 },
  Styropek: { kg: 800, lb: null },
};
// Heaviest real delivery on file. Above this the review warns (usually a repeated page).
export const MAX_DELIVERY_KG = 20000;

const ROW_TOLERANCE = 4; // pt

export function groupRows(items: CoaTextItem[]): string[] {
  const rows: { y: number; cells: { x: number; s: string }[] }[] = [];
  for (const it of items) {
    const s = it.str.trim();
    if (!s) continue;
    let row = rows.find((r) => Math.abs(r.y - it.y) <= ROW_TOLERANCE);
    if (!row) rows.push((row = { y: it.y, cells: [] }));
    row.cells.push({ x: it.x, s });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.cells.sort((a, b) => a.x - b.x).map((c) => c.s).join(" ").replace(/\s+/g, " "));
}

function pick(rows: string[], re: RegExp): string | null {
  for (const r of rows) {
    const m = r.match(re);
    if (m) return m[1].trim();
  }
  return null;
}

// The result is always the LAST number on the row (earlier ones are limits or test codes).
function lastNumber(rows: string[], re: RegExp): number | null {
  const row = rows.find((r) => re.test(r));
  const nums = row?.match(/\d+\.\d+/g);
  return nums ? Number(nums[nums.length - 1]) : null;
}

export function bagsFromWeight(supplier: CoaSupplier, weight: number, unit: "kg" | "lb"): number | null {
  const per = BAG_SIZE[supplier][unit];
  if (!per || !(weight > 0)) return null;
  const n = Math.round(weight / per);
  // 0.5% per bag absorbs a rounded total without ever accepting a part bag.
  return n >= 1 && Math.abs(weight - n * per) <= n * per * 0.005 && Math.abs(weight / per - n) < 0.25 ? n : null;
}

export function parseCoaPage(rows: string[], page: number): CoaLine {
  const text = rows.join("\n");
  const line: CoaLine = {
    page, supplier: null, bead_type: null, lot_no: null, weight: null, weight_unit: null, bags: null,
    delivery_no: null, po_no: null, pentane_pct: null, moisture_pct: null, issues: [],
  };
  const isCoa = /certificate of analysis/i.test(text);
  line.supplier = !isCoa ? null : /Epsilyte/i.test(text) ? "Epsilyte" : /Styropek/i.test(text) ? "Styropek" : null;
  if (!line.supplier) { line.issues.push("unreadable"); return line; }

  const eps = line.supplier === "Epsilyte";
  line.lot_no = pick(rows, eps ? /^Lot: *([A-Z0-9-]+)/i : /^Lot ?#: *([A-Z0-9-]+)/i);
  line.delivery_no = pick(rows, eps ? /^Delivery Number: *([A-Z0-9-]+)/i : /^Delivery: *([A-Z0-9-]+)/i);
  line.po_no = pick(rows, /^Customer PO: *([A-Z0-9-]+)/i);
  if (eps) {
    // "S5454 -275 / S5454" → the part after the slash
    line.bead_type = pick(rows, /^Product\/SKU:.*\/ *([A-Z0-9]+)/i);
  } else {
    // "STYROPEK BFM 295 (800kg SS)" → BFM295
    line.bead_type = pick(rows, /^Product Name:.*?\b(BFM? ?\d{3}[A-Z]?)\b/i)?.replace(/\s/g, "").toUpperCase() ?? null;
  }
  const w = pick(rows, eps ? /^Weight: *([\d,.]+ *(?:lb|kg))/i : /UOM: *([\d,.]+ *(?:kg|lb))/i)?.match(/^([\d,.]+) *(lb|kg)/i);
  if (w) {
    line.weight = Number(w[1].replace(/,/g, ""));
    line.weight_unit = w[2].toLowerCase() as "kg" | "lb";
    line.bags = bagsFromWeight(line.supplier, line.weight, line.weight_unit);
  }
  line.pentane_pct = lastNumber(rows, /pentan[eo]/i);
  line.moisture_pct = lastNumber(rows, /^moisture/i);

  if (!line.lot_no) line.issues.push("no_lot");
  if (!line.bead_type) line.issues.push("no_bead_type");
  if (!line.delivery_no) line.issues.push("no_delivery");
  if (line.weight === null) line.issues.push("no_weight");
  else if (line.bags === null) line.issues.push("bags_not_whole");
  return line;
}

// Pages that repeat an earlier page's lot + weight. NEVER drop these automatically: delivery
// 80089944 had a genuine repeat (both bags arrived), delivery 80115388 almost certainly did not.
export function repeatedPages(lines: CoaLine[]): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  for (const l of lines) {
    if (!l.lot_no) continue;
    const k = `${l.supplier}|${l.delivery_no}|${l.lot_no}|${l.weight}`;
    if (seen.has(k)) out.push(l.page);
    seen.add(k);
  }
  return out;
}

export function totalKg(lines: { supplier: CoaSupplier | null; bags: number | null }[]): number {
  return lines.reduce((s, l) => s + (l.supplier && l.bags ? l.bags * BAG_SIZE[l.supplier].kg : 0), 0);
}
