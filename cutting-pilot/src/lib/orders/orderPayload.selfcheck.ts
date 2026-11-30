// src/lib/orders/orderPayload.selfcheck.ts — ord-dash-03
// Parity proof for the payload extraction. `legacyBuild` / `legacyShipTo` / `legacyPrepare` are
// VERBATIM copies of OrderEntryForm's inline code as of 485d6b1 (handleSubmit's payload literal, the
// "── Ship-to verification" block after the fetch, and handleSlipFile's line post-processing), wrapped
// so the closure variables come from a plain state object. The extracted helpers must produce
// JSON.stringify-equal output (ship_to_verified_at masked).
// Run with: npx tsx --tsconfig tsconfig.json src/lib/orders/orderPayload.selfcheck.ts  (from cutting-pilot/).
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import { draftsSummary, type LoadTimeDraft } from "@/components/orders/LoadTimesEditor";
import { computeTotalBdft } from "../bdft";
import { matchLineItemToPart, partDimsString, hbSlipDims, type Part } from "../partMatch";
import { buildOrderPayload, fileToBase64, prepareSlipLines, type OrderDraftFields, type OrderPayload } from "./orderPayload";
import { applyShipToChoice } from "./shipTo";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}\n   expected ${e}`);
}

// ── The form's state, as it was held in useState (names unchanged) ──────────────────────────────
interface FormState {
  customer: string; poNumber: string; invoiceNumber: string;
  shipToCompany: string; shipToAttention: string; shipToStreet: string; shipToCity: string; shipToState: string; shipToZip: string;
  customerPickup: boolean; carrier: string; shipDate: string; deliveryTime: string; loadTimes: LoadTimeDraft[];
  scrapPickup: string; contactName: string; contactPhone: string;
  procCrossCutter: boolean; procHoleCutter: boolean; procMainLine: boolean; procBlueLine: boolean; procLaminate: boolean;
  loadCount: string; lineItems: OrderLineItem[];
  cuttingInstructions: string; packingInstructions: string; notes: string;
  packingSlipFilename: string; packingSlipBase64: string; offloadZonesEnabled: boolean;
}

// ── VERBATIM: handleSubmit's payload literal (485d6b1 OrderEntryForm.tsx L665–715) ─────────────────
function legacyBuild(s: FormState): OrderPayload {
  const {
    customer, poNumber, invoiceNumber, shipToCompany, shipToAttention, shipToStreet, shipToCity, shipToState, shipToZip,
    customerPickup, carrier, shipDate, deliveryTime, loadTimes, scrapPickup, contactName, contactPhone,
    procCrossCutter, procHoleCutter, procMainLine, procBlueLine, procLaminate, loadCount, lineItems,
    cuttingInstructions, packingInstructions, notes, packingSlipFilename, packingSlipBase64, offloadZonesEnabled,
  } = s;
  const totalBdft = computeTotalBdft(lineItems);
    const payload: OrderPayload = {
      customer: customer.trim(),
      po_number: poNumber.trim(),
      invoice_number: invoiceNumber.trim(),
      ship_to_company: shipToCompany.trim(),
      ship_to_attention: shipToAttention.trim(),
      ship_to_street: shipToStreet.trim(),
      ship_to_city: shipToCity.trim(),
      ship_to_state: shipToState.trim(),
      ship_to_zip: shipToZip.trim(),
      customer_pickup: customerPickup,
      carrier: carrier.trim(),
      ship_date: shipDate,
      // dlv-03: createJob is unchanged — the typed pattern if any, else the expanded rows' summary.
      delivery_time: deliveryTime.trim() || draftsSummary(loadTimes),
      scrap_pickup: scrapPickup,
      contact_name: contactName.trim(),
      contact_phone: contactPhone.trim(),
      processes: [
        { name: "Cross Cutter", completed: false, checked: procCrossCutter },
        { name: "Hole Cutter", completed: false, checked: procHoleCutter },
        { name: "Main Line", completed: false, checked: procMainLine },
        { name: "Blue Line", completed: false, checked: procBlueLine },
        { name: "Laminate", completed: false, checked: procLaminate },
      ]
        .filter((p) => p.checked)
        .map((p) => ({ name: p.name, completed: p.completed })),
      load_count: Number.isFinite(Number(loadCount)) && Number(loadCount) > 0 ? Number(loadCount) : 1,
      total_bdft: totalBdft,
      cutting_instructions: cuttingInstructions.trim(),
      packing_instructions: packingInstructions.trim(),
      notes: notes.trim(),
      ...(packingSlipFilename ? { packing_slip_filename: packingSlipFilename } : {}),
      ...(packingSlipFilename && invoiceNumber.trim() ? { packing_slip_invoice: invoiceNumber.trim() } : {}),
      ...(packingSlipBase64 ? { packing_slip_pdf: packingSlipBase64 } : {}),
      source: packingSlipBase64 ? "packing_slip" : "manual",
      offload_zones_enabled: offloadZonesEnabled,
      line_items: lineItems
        .filter((li) => li.part_number.trim() || li.description.trim())
        .map((li) => ({
          part_number: li.part_number.trim(),
          description: li.description.trim(),
          quantity: Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
          dimensions: li.dimensions.trim(),
          density: li.density.trim(),
          ...(li.part_id ? { part_id: li.part_id } : {}),
          ...(li.offload_seq != null ? { offload_seq: li.offload_seq } : {}),
          ...(li.zone_label ? { zone_label: li.zone_label } : {}),
          ...(li.zone_bdft != null ? { zone_bdft: li.zone_bdft } : {}),
        })),
    };
  return payload;
}

// ── VERBATIM: the ship-to block after the fetch (L739–758); the modal answer is `choice` ──────────
function legacyShipTo(payload: OrderPayload, result: any, choice: "use" | "keep" | undefined): OrderPayload {
      let finalStatus: string = result.status || "unverifiable";
      if (result.status === "corrected" && result.standardized) {
        if (choice === "use") {
          payload.ship_to_street = result.standardized.street || payload.ship_to_street;
          payload.ship_to_street2 = result.standardized.street2 || "";
          payload.ship_to_city = result.standardized.city || payload.ship_to_city;
          payload.ship_to_state = result.standardized.state || payload.ship_to_state;
          payload.ship_to_zip = result.standardized.zip || payload.ship_to_zip;
          finalStatus = "corrected";
        } else {
          finalStatus = "kept_original";
        }
      }
      payload.ship_to_verified = finalStatus;
      payload.ship_to_standardized = result.standardized || null;
      payload.ship_to_verified_at = new Date().toISOString();
  return payload;
}

// ── VERBATIM: handleSlipFile's line post-processing (L323–344); loadParts stands in for loadPartsLibrary ─
async function legacyPrepare(lineItemsIn: OrderLineItem[], loadParts: () => Promise<Part[]>): Promise<OrderLineItem[]> {
        let items = lineItemsIn;
        // Auto-match each parsed line to the parts library (fail-open: unmatched rows stay blank
        // for manual entry / the "From parts library" picker).
        try {
          const parts = await loadParts();
          items = items.map((li) => {
            const m = matchLineItemToPart(li, parts);
            return m
              ? { ...li, part_id: m.part.id, part_number: m.part.part_number,
                  dimensions: li.dimensions || partDimsString(m.part) }
              : li;
          });
        } catch {
          /* parts unavailable — leave rows for manual entry */
        }
        items = items.map((li) => (li.dimensions ? li : { ...li, dimensions: hbSlipDims(li) }));
        // slip-parse-05: delivery order, same as legacy prefillForm — zoned lines by offload_seq
        // ascending (no seq → 999), unzoned lines after in their original parse order.
        const zoned = items.filter((li) => li.zone_label);
        const unzoned = items.filter((li) => !li.zone_label);
        zoned.sort((a, b) => (a.offload_seq ?? 999) - (b.offload_seq ?? 999));
        items = [...zoned, ...unzoned];
  return items;
}

function toFields(s: FormState): OrderDraftFields {
  const { loadTimes, ...rest } = s;
  return { ...rest, loadTimesSummary: draftsSummary(loadTimes) };
}
const mask = (p: OrderPayload) => ({ ...p, ...(p.ship_to_verified_at ? { ship_to_verified_at: "<t>" } : {}) });
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const BLANK: FormState = {
  customer: "", poNumber: "", invoiceNumber: "", shipToCompany: "", shipToAttention: "", shipToStreet: "", shipToCity: "",
  shipToState: "", shipToZip: "", customerPickup: false, carrier: "", shipDate: "", deliveryTime: "", loadTimes: [],
  scrapPickup: "", contactName: "", contactPhone: "", procCrossCutter: false, procHoleCutter: false, procMainLine: false,
  procBlueLine: false, procLaminate: false, loadCount: "1", lineItems: [{ part_number: "", description: "", quantity: "", dimensions: "", density: "" }],
  cuttingInstructions: "", packingInstructions: "", notes: "", packingSlipFilename: "", packingSlipBase64: "", offloadZonesEnabled: false,
};
const draft = (n: number, date: string | null, minutes: number | null): LoadTimeDraft =>
  ({ load_number: n, delivery_date: date, delivery_minutes: minutes, source: null, prev_display: null, changed_unacked: false });

const CASES: Record<string, FormState> = {
  manual: {
    ...BLANK, customer: "  Acme Test Co ", poNumber: " PO-77 ", invoiceNumber: " T-1001 ", shipToStreet: "1 Main St ", shipToCity: "Sanford",
    shipToState: "FL", shipToZip: " 32771", shipDate: "2026-12-03", procMainLine: true, carrier: " R+L ", scrapPickup: "YES",
    contactName: " Jo ", contactPhone: "555 ", cuttingInstructions: " cut it ", packingInstructions: "\tpack\n", notes: " n ",
    lineItems: [{ part_number: " P-100 ", description: "Block 1.0#", quantity: "12", dimensions: ' 2" x 48" x 96" ', density: " 1.0 RC " }],
  },
  "slip with zones": {
    ...BLANK, customer: "HealthFirst", invoiceNumber: "4404", shipToCompany: "HealthFirst", shipToStreet: "1 Way", shipToCity: "Cocoa",
    shipToState: "FL", shipToZip: "32922", shipDate: "2026-09-28", procMainLine: true, procBlueLine: true, procCrossCutter: true,
    packingSlipFilename: "INV_4404.pdf", packingSlipBase64: "JVBERi0xLjc=", offloadZonesEnabled: true,
    lineItems: [
      { part_number: "", description: "Holey Board 1.0# 1\"", quantity: "24", dimensions: '48" x 24" x 1"', density: "1.0 RC", offload_seq: 1, zone_label: "AMBULANCE CANOPY", zone_bdft: 15840, part_id: "part-hb1" },
      { part_number: "HT4040", description: "Taper", quantity: "10", dimensions: '2.5>4" x 39" x 80"', density: "1.0 RC", offload_seq: 2, zone_label: "BLDG E - LOW ROOF", zone_bdft: 0 },
      { part_number: "X", description: "", quantity: "3", dimensions: '1" x 1" x 1"', density: "", offload_seq: null, zone_label: null, zone_bdft: null },
    ],
  },
  pickup: {
    ...BLANK, customer: "Pick Up Inc", customerPickup: true, procBlueLine: true, packingSlipFilename: "slip.pdf", // filename, no invoice → no packing_slip_invoice
    lineItems: [{ part_number: "A", description: "B", quantity: "abc", dimensions: "1x2x3", density: "" }],
  },
  "multi-load, delivery-time pattern typed": {
    ...BLANK, customer: "Multi", procMainLine: true, loadCount: "3", deliveryTime: "  8:00AM & HRLY ",
    loadTimes: [draft(1, "2026-12-03", 480), draft(2, "2026-12-03", 540), draft(3, "2026-12-03", 600)],
    lineItems: [{ part_number: "A", description: "", quantity: "2", dimensions: '2" x 48" x 96"', density: "1.0 RC" }],
  },
  "multi-load, expanded rows only (summary fallback)": {
    ...BLANK, customer: "Multi", procMainLine: true, loadCount: "3", deliveryTime: "   ",
    loadTimes: [draft(1, "2026-12-03", 480), draft(2, "2026-12-04", 540), draft(3, null, null)],
    lineItems: [{ part_number: "A", description: "", quantity: "2", dimensions: '2" x 48" x 96"', density: "1.0 RC" }],
  },
  "blank lines filtered": {
    ...BLANK, customer: "Blanks", procMainLine: true, loadCount: "0",
    lineItems: [
      { part_number: "  ", description: " ", quantity: "5", dimensions: '9" x 9" x 9"', density: "" },
      { part_number: "", description: "Real", quantity: "4", dimensions: '2" x 48" x 96"', density: "" },
      { part_number: "", description: "", quantity: "", dimensions: "", density: "" },
    ],
  },
  "bad load count text": { ...BLANK, customer: "LC", procLaminate: true, procHoleCutter: true, loadCount: "abc" },
};

for (const [name, s] of Object.entries(CASES)) {
  eq(`payload: ${name}`, buildOrderPayload(toFields(clone(s))), legacyBuild(clone(s)));
}
check("multi-load summary fallback is non-empty", !!buildOrderPayload(toFields(CASES["multi-load, expanded rows only (summary fallback)"])).delivery_time);
check("blank-line case keeps one line", buildOrderPayload(toFields(CASES["blank lines filtered"])).line_items.length === 1);

// ── Ship-to apply ─────────────────────────────────────────────────────────────────────────────
const STD = { street: "999 CORRECTED RD", street2: "STE 2", city: "ORLANDO", state: "FL", zip: "32801", zip4: "1234" };
const SHIP_CASES: Array<[string, any, "use" | "keep" | undefined]> = [
  ["verified", { status: "verified", standardized: { ...STD } }, undefined],
  ["corrected → use", { status: "corrected", standardized: { ...STD } }, "use"],
  ["corrected → keep", { status: "corrected", standardized: { ...STD } }, "keep"],
  ["corrected, blank std fields → use keeps entered", { status: "corrected", standardized: { street: "", city: "", state: "", zip: "" } }, "use"],
  ["corrected, no standardized", { status: "corrected" }, undefined],
  ["unverifiable", { status: "unverifiable", standardized: null }, undefined],
  ["no status", {}, undefined],
];
for (const [name, result, choice] of SHIP_CASES) {
  const base = legacyBuild(clone(CASES.manual));
  eq(`ship-to: ${name}`, mask(applyShipToChoice(clone(base), clone(result), choice)), mask(legacyShipTo(clone(base), clone(result), choice)));
}

// ── Slip line preparation ─────────────────────────────────────────────────────────────────────
const PARTS: Part[] = [
  { id: "p-1", part_number: "HT4040", length_in: 80, width_in: 39, height_in: 4, category: "Tapered" },
  { id: "p-2", part_number: "BLK-96", length_in: 96, width_in: 48, height_in: 2, category: "Blocks" },
];
const SLIP_LINES: OrderLineItem[] = [
  { part_number: "", description: "Plain 2x48x96", quantity: "4", dimensions: '96" x 48" x 2"', density: "1.0 RC" },
  { part_number: "", description: "HT4040 taper", quantity: "2", dimensions: "", density: "1.0 RC", zone_label: "Z2", offload_seq: 2 },
  { part_number: "", description: "Holey Board 1.0# 1\"", category: "Holey Board", thickness: 1, quantity: "24", dimensions: "", density: "1.0 RC", zone_label: "Z1", offload_seq: 1 },
  { part_number: "", description: "No seq zone", quantity: "1", dimensions: "", density: "", zone_label: "ZX", offload_seq: null },
  { part_number: "", description: "Unzoned tail", quantity: "1", dimensions: '1" x 1" x 1"', density: "" },
];
(async () => {
  eq("prepare: parts matched", prepareSlipLines(clone(SLIP_LINES), PARTS), await legacyPrepare(clone(SLIP_LINES), async () => PARTS));
  eq("prepare: parts unavailable (null ≡ load throws)", prepareSlipLines(clone(SLIP_LINES), null), await legacyPrepare(clone(SLIP_LINES), async () => { throw new Error("x"); }));
  eq("prepare: empty parts", prepareSlipLines(clone(SLIP_LINES), []), await legacyPrepare(clone(SLIP_LINES), async () => []));
  const prepared = prepareSlipLines(clone(SLIP_LINES), PARTS);
  eq("prepare: zoned-first order", prepared.map((l) => l.zone_label ?? null), ["Z1", "Z2", "ZX", null, null]);
  check("prepare: the parts case really matches (part_id set)", prepared.some((l) => !!l.part_id), JSON.stringify(prepared));

  // ── fileToBase64 ─────────────────────────────────────────────────────────────────────────────
  const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x80, 0x7f]);
  eq("fileToBase64", await fileToBase64(new Blob([bytes])), Buffer.from(bytes).toString("base64"));

  const failed = results.filter((r) => !r.pass);
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `\n   ${r.detail}`}`);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
})();
