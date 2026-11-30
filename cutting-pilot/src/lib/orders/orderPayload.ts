// src/lib/orders/orderPayload.ts — ord-dash-03
// The ONE builder for the POST /v2/api/orders body. Extracted behaviour-identical from
// OrderEntryForm's handleSubmit / handleSlipFile so the single-order form and the desk's batch
// packing-slip upload can never drift. orderPayload.selfcheck.ts proves JSON.stringify-equality
// against a verbatim copy of the old inline code.
// Relative / type-only imports on purpose: selfchecks run under tsx, and the slip helpers stay
// free of React.
import type { OrderLineItem } from "@/components/orders/OrderEntryForm";
import { computeTotalBdft } from "../bdft";
import { matchLineItemToPart, partDimsString, hbSlipDims, type Part } from "../partMatch";

export interface OrderPayload {
  customer: string;
  po_number: string;
  invoice_number: string;
  ship_to_company: string;
  ship_to_attention: string;
  ship_to_street: string;
  ship_to_city: string;
  ship_to_state: string;
  ship_to_zip: string;
  ship_to_street2?: string;
  ship_to_verified?: string;
  ship_to_standardized?: unknown;
  ship_to_verified_at?: string;
  customer_pickup: boolean;
  carrier: string;
  delivery_time: string;
  scrap_pickup: string;
  contact_name: string;
  contact_phone: string;
  processes: Array<{ name: string; completed: boolean }>;
  ship_date: string;
  load_count: number;
  total_bdft: number;
  cutting_instructions: string;
  packing_instructions: string;
  notes: string;
  packing_slip_filename?: string;
  packing_slip_invoice?: string;
  offload_zones_enabled?: boolean; // slip-parse-05
  source?: "manual" | "packing_slip"; // quickwin-03: slip PDF attached → packing_slip
  line_items: Array<{
    part_number: string;
    description: string;
    quantity: number;
    dimensions: string;
    density: string;
    offload_seq?: number;
    zone_label?: string;
    zone_bdft?: number;
  }>;
}

/** Everything the order form holds that reaches the payload, as plain values. */
export interface OrderDraftFields {
  customer: string;
  poNumber: string;
  invoiceNumber: string;
  shipToCompany: string;
  shipToAttention: string;
  shipToStreet: string;
  shipToCity: string;
  shipToState: string;
  shipToZip: string;
  customerPickup: boolean;
  carrier: string;
  shipDate: string;
  /** The Delivery time pattern text as typed. */
  deliveryTime: string;
  /** draftsSummary(loadTimes) — the fallback when no pattern is typed. */
  loadTimesSummary: string;
  scrapPickup: string;
  contactName: string;
  contactPhone: string;
  procCrossCutter: boolean;
  procHoleCutter: boolean;
  procMainLine: boolean;
  procBlueLine: boolean;
  procLaminate: boolean;
  /** The Load count input's raw text. */
  loadCount: string;
  lineItems: OrderLineItem[];
  cuttingInstructions: string;
  packingInstructions: string;
  notes: string;
  packingSlipFilename: string;
  packingSlipBase64: string;
  offloadZonesEnabled: boolean;
}

export function buildOrderPayload(f: OrderDraftFields): OrderPayload {
  return {
    customer: f.customer.trim(),
    po_number: f.poNumber.trim(),
    invoice_number: f.invoiceNumber.trim(),
    ship_to_company: f.shipToCompany.trim(),
    ship_to_attention: f.shipToAttention.trim(),
    ship_to_street: f.shipToStreet.trim(),
    ship_to_city: f.shipToCity.trim(),
    ship_to_state: f.shipToState.trim(),
    ship_to_zip: f.shipToZip.trim(),
    customer_pickup: f.customerPickup,
    carrier: f.carrier.trim(),
    ship_date: f.shipDate,
    // dlv-03: createJob is unchanged — the typed pattern if any, else the expanded rows' summary.
    delivery_time: f.deliveryTime.trim() || f.loadTimesSummary,
    scrap_pickup: f.scrapPickup,
    contact_name: f.contactName.trim(),
    contact_phone: f.contactPhone.trim(),
    processes: [
      { name: "Cross Cutter", completed: false, checked: f.procCrossCutter },
      { name: "Hole Cutter", completed: false, checked: f.procHoleCutter },
      { name: "Main Line", completed: false, checked: f.procMainLine },
      { name: "Blue Line", completed: false, checked: f.procBlueLine },
      { name: "Laminate", completed: false, checked: f.procLaminate },
    ]
      .filter((p) => p.checked)
      .map((p) => ({ name: p.name, completed: p.completed })),
    load_count: Number.isFinite(Number(f.loadCount)) && Number(f.loadCount) > 0 ? Number(f.loadCount) : 1,
    total_bdft: computeTotalBdft(f.lineItems),
    cutting_instructions: f.cuttingInstructions.trim(),
    packing_instructions: f.packingInstructions.trim(),
    notes: f.notes.trim(),
    ...(f.packingSlipFilename ? { packing_slip_filename: f.packingSlipFilename } : {}),
    ...(f.packingSlipFilename && f.invoiceNumber.trim() ? { packing_slip_invoice: f.invoiceNumber.trim() } : {}),
    ...(f.packingSlipBase64 ? { packing_slip_pdf: f.packingSlipBase64 } : {}),
    source: f.packingSlipBase64 ? "packing_slip" : "manual",
    offload_zones_enabled: f.offloadZonesEnabled,
    line_items: f.lineItems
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
}

/**
 * Slip line post-processing from handleSlipFile: auto-match each parsed line to the parts library
 * (fail-open — `parts` null, or a throw while matching, leaves the rows unmatched), fill Holey Board
 * dims, then delivery order (slip-parse-05, legacy prefillForm): zoned lines by offload_seq ascending
 * (no seq → 999), unzoned lines after in their original parse order.
 */
export function prepareSlipLines(items: OrderLineItem[], parts: Part[] | null): OrderLineItem[] {
  if (parts) {
    try {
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
  }
  items = items.map((li) => (li.dimensions ? li : { ...li, dimensions: hbSlipDims(li) }));
  const zoned = items.filter((li) => li.zone_label);
  const unzoned = items.filter((li) => !li.zone_label);
  zoned.sort((a, b) => (a.offload_seq ?? 999) - (b.offload_seq ?? 999));
  return [...zoned, ...unzoned];
}

/** The raw PDF bytes as base64 (the server persists the attachment on POST). Throws if unreadable. */
export async function fileToBase64(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}
