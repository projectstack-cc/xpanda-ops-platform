// src/lib/productionCoa.selfcheck.ts
// Guarded dev self-check for productionCoa.ts (same shape as productionHistory.selfcheck.ts). Fixtures are
// rows rebuilt from real COAs. Not part of the production build path.
import { bagsFromWeight, groupRows, parseCoaPage, repeatedPages, totalKg } from "./productionCoa";

interface CheckResult { name: string; pass: boolean; detail?: string }

const EPS_P1: string[] = [
  "Epsilyte LLC",
  "Certificate of Analysis",
  "Customer: XPANDA FOAM LLC",
  "Destination: 1090 Gills Dr",
  "Orlando FL 32824",
  "Origin of Goods: Epsilyte LLC",
  "501 Brunner St.",
  "Peru IL US",
  "Customer PO: 2065",
  "Order Number: 62906",
  "Ship Date: 12/17/2026",
  "Delivery Number: Q052498",
  "Product/SKU: S5454 -275 / S5454",
  "Product Description: Grade 54 - Modified 4% Bead 5",
  "Customer Part #: Trailer/Container:",
  "Lot: 612P25S0034",
  "Weight: 2,203.00 lb",
  "ANALYTICAL RESULTS",
  "DETERMINATION REQUIREMENTS RESULT",
  "14 Mesh US, 1.44 mm <= 10.00 % MAXIMUM 0.53 %",
  "18 Mesh US, 1.00 mm <= 100.00 % MAXIMUM 41.63 %",
  "20 Mesh US, 0.84 mm <= 100.00 % MAXIMUM 40.20 %",
  "25 Mesh US, 0.71 mm <= 100.00 % MAXIMUM 17.17 %",
  "30 Mesh US, 0.59 mm <= 5.00 % MAXIMUM 0.47 %",
  "35 Mesh US, 0.50 mm <= 0.50 % MAXIMUM 0.00 %",
  "40 Mesh US, 0.42 mm <= 0.10 % MAXIMUM 0.00 %",
  "Pan <= 0.10 % MAXIMUM 0.00 %",
  "Average Pentane 4.50 =< Value =< 5.10% 4.67 %",
  "Moisture <= 0.90 % MAXIMUM 0.34 %"
];
const EPS_P2: string[] = [
  "Epsilyte LLC",
  "Certificate of Analysis",
  "Customer: XPANDA FOAM LLC",
  "Destination: 1090 Gills Dr",
  "Orlando FL 32824",
  "Origin of Goods: Epsilyte LLC",
  "501 Brunner St.",
  "Peru IL US",
  "Customer PO: 2065",
  "Order Number: 62906",
  "Ship Date: 12/17/2026",
  "Delivery Number: Q052498",
  "Product/SKU: S5454 -275 / S5454",
  "Product Description: Grade 54 - Modified 4% Bead 5",
  "Customer Part #: Trailer/Container:",
  "Lot: 612P25S0041",
  "Weight: 41,857.00 lb",
  "ANALYTICAL RESULTS",
  "DETERMINATION REQUIREMENTS RESULT",
  "14 Mesh US, 1.44 mm <= 10.00 % MAXIMUM 0.93 %",
  "18 Mesh US, 1.00 mm <= 100.00 % MAXIMUM 49.40 %",
  "20 Mesh US, 0.84 mm <= 100.00 % MAXIMUM 36.63 %",
  "25 Mesh US, 0.71 mm <= 100.00 % MAXIMUM 12.67 %",
  "30 Mesh US, 0.59 mm <= 5.00 % MAXIMUM 0.37 %",
  "35 Mesh US, 0.50 mm <= 0.50 % MAXIMUM 0.00 %",
  "40 Mesh US, 0.42 mm <= 0.10 % MAXIMUM 0.00 %",
  "Pan <= 0.10 % MAXIMUM 0.00 %",
  "Average Pentane 4.50 =< Value =< 5.10% 4.65 %",
  "Moisture <= 0.90 % MAXIMUM 0.33 %"
];
const STY_BFM395: string[] = [
  "Date: 10/20/2026",
  "Customer Name: XPANDA FOAM, LLC",
  "Plant: ORLANDO FL",
  "CERTIFICATE OF ANALYSIS",
  "The Product listed below has met the manufacturing specifications and quality control requirements",
  "od Styropek USA, INC",
  "Product Name: STYROPEK BFM 395 (800kg SS)",
  "Article/Product #: 510101600",
  "Lot #: 30F11454C",
  "Quality / UOM: 4,000 KG",
  "Packing Type: Super Sack 800Kg",
  "Scheduled Delivery Date: 10/21/2026",
  "Delivery: 80111747",
  "Styropek Order: 65915",
  "Customer PO: 1260",
  "Test description Test code Result Unit",
  "% PENTANO MPE-201 4.55 %"
];
const STY_BFM295: string[] = [
  "Date: 06/02/2026",
  "Customer Name: XPANDA FOAM, LLC",
  "Plant: ORLANDO FL",
  "CERTIFICATE OF ANALYSIS",
  "The Product listed below has met the manufacturing specifications and quality control requirements",
  "od Styropek USA, INC",
  "Product Name: STYROPEK BFM 295 (800kg SS)",
  "Article/Product #: 510101599",
  "Lot #: 30F06553I",
  "Quality / UOM: 800 KG",
  "Packing Type: Super Sack 800Kg",
  "Scheduled Delivery Date: 06/01/2026",
  "Delivery: 80089944",
  "Styropek Order: 53331",
  "Customer PO: 1232",
  "Test description Test code Result Unit",
  "% PENTANO MPE-201 4.54 %",
  "Granulometría, % MPE-243 99.99 %"
];
const STY_2025: string[] = [
  "Date: 10/17/2025",
  "Customer Name: XPanda Foam, LLC",
  "Plant: ORLANDO FL",
  "CERTIFICATE OF ANALYSIS",
  "The Product listed below has met the manufacturing specifications and quality control requirements",
  "od Styropek USA, INC",
  "Product Name: STYROPEK BF 295 (800KG SS)",
  "Article/Product #: 510101531",
  "Lot #: 42E23464N",
  "Quality / UOM: 3,200 KG",
  "Packing Type: Super Sack 800Kg",
  "Scheduled Delivery Date: 10/20/2025",
  "Delivery: 80055505",
  "Styropek Order: 32461",
  "Customer PO: 1205",
  "Test description Test code Result Unit",
  "PENTANE CONTENT, % G.C. 6.09 %"
];

export function runProductionCoaSelfCheck(): { pass: boolean; results: CheckResult[] } {
  const results: CheckResult[] = [];
  const eq = (name: string, got: unknown, want: unknown) =>
    results.push({ name, pass: JSON.stringify(got) === JSON.stringify(want), detail: `${JSON.stringify(got)} vs ${JSON.stringify(want)}` });
  const key = (rows: string[]) => {
    const l = parseCoaPage(rows, 1);
    return [l.supplier, l.bead_type, l.lot_no, l.weight, l.weight_unit, l.bags, l.delivery_no, l.po_no, l.pentane_pct, l.moisture_pct, l.issues.length];
  };
  eq("Epsilyte 1 bag (lb)", key(EPS_P1), ["Epsilyte", "S5454", "612P25S0034", 2203, "lb", 1, "Q052498", "2065", 4.67, 0.34, 0]);
  eq("Epsilyte 19 bags (lb)", key(EPS_P2), ["Epsilyte", "S5454", "612P25S0041", 41857, "lb", 19, "Q052498", "2065", 4.65, 0.33, 0]);
  eq("Styropek BFM395", key(STY_BFM395), ["Styropek", "BFM395", "30F11454C", 4000, "kg", 5, "80111747", "1260", 4.55, null, 0]);
  eq("Styropek BFM295 (extra bead-size row)", key(STY_BFM295), ["Styropek", "BFM295", "30F06553I", 800, "kg", 1, "80089944", "1232", 4.54, null, 0]);
  eq("Styropek 2025 layout", key(STY_2025), ["Styropek", "BF295", "42E23464N", 3200, "kg", 4, "80055505", "1205", 6.09, null, 0]);

  eq("full Epsilyte truck", bagsFromWeight("Epsilyte", 44060, "lb"), 20);
  eq("full Styropek truck", bagsFromWeight("Styropek", 20000, "kg"), 25);
  eq("part bag refused", bagsFromWeight("Styropek", 4400, "kg"), null);
  eq("Styropek in lb refused", bagsFromWeight("Styropek", 1764, "lb"), null);
  eq("zero refused", bagsFromWeight("Epsilyte", 0, "lb"), null);

  const a = parseCoaPage(STY_BFM295, 2), b = parseCoaPage(STY_BFM295, 3);
  eq("repeated page flagged", repeatedPages([a, b]), [3]);
  eq("different lots not flagged", repeatedPages([parseCoaPage(EPS_P1, 1), parseCoaPage(EPS_P2, 2)]), []);
  eq("delivery total", totalKg([parseCoaPage(EPS_P1, 1), parseCoaPage(EPS_P2, 2)]), 20000);
  eq("non-COA page", parseCoaPage(["Safety Data Sheet", "Epsilyte LLC"], 1).issues, ["unreadable"]);
  eq("blank (scanned) page", parseCoaPage([], 1).issues, ["unreadable"]);
  eq("missing weight", parseCoaPage(EPS_P1.filter((r) => !r.startsWith("Weight")), 1).issues, ["no_weight"]);
  eq("rows rebuilt from position, not order", groupRows([
    { str: "2,203.00 lb", x: 208, y: 500.5 }, { str: "Lot:", x: 45, y: 520 }, { str: "Weight:", x: 45, y: 499 }, { str: "612P25S0034", x: 208, y: 521 }, { str: " ", x: 1, y: 1 },
  ]), ["Lot: 612P25S0034", "Weight: 2,203.00 lb"]);

  return { pass: results.every((r) => r.pass), results };
}
