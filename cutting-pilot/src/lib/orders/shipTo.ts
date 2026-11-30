// src/lib/orders/shipTo.ts — ord-dash-03
// Ship-to verification (Lob via legacy POST /api/address/validate), fail-open. Extracted
// behaviour-identical from OrderEntryForm's "── Ship-to verification" block so the form and the
// desk's batch upload share it. The form still asks the operator (AddressCorrectionModal); batch
// uses autoAcceptCorrection (scope decision 6) instead.
import type { OrderPayload } from "./orderPayload";

export interface AddressLike {
  street?: string;
  street2?: string;
  city?: string;
  state?: string;
  zip?: string;
  /** Lob returns the +4 separately (components.zip_code_plus_4). */
  zip4?: string;
}

export interface ShipToResult {
  status: string;
  standardized?: AddressLike | null;
}

/** Street, city, state and ZIP all present — the only case the form verifies. */
export function hasFullShipTo(payload: OrderPayload): boolean {
  return !!(payload.ship_to_street && payload.ship_to_city && payload.ship_to_state && payload.ship_to_zip);
}

/** The raw validate result; any failure → { status: "unverifiable" }. Never throws. */
export async function validateShipTo(payload: OrderPayload): Promise<ShipToResult> {
  let result: any = { status: "unverifiable" };
  try {
    const vr = await fetch("/api/address/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        street: payload.ship_to_street,
        street2: "",
        city: payload.ship_to_city,
        state: payload.ship_to_state,
        zip: payload.ship_to_zip,
      }),
    });
    const vb = await vr.json();
    if (vr.ok && vb?.data) result = vb.data;
  } catch {
    result = { status: "unverifiable" };
  }
  return result;
}

/**
 * Applies the result to the payload IN PLACE (key order matters for parity): on a "corrected"
 * result with a standardized address, `choice` "use" takes the standardized fields (status
 * corrected) and "keep" leaves them (status kept_original). Then sets ship_to_verified /
 * _standardized / _verified_at exactly as the form did.
 */
export function applyShipToChoice(payload: OrderPayload, result: ShipToResult, choice?: "use" | "keep"): OrderPayload {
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

const norm = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim().toUpperCase();

function splitZip(zip: string | undefined, zip4?: string): { five: string; four: string } {
  const z = String(zip ?? "").replace(/\s+/g, "");
  const m = z.match(/^(\d{5})(?:-?(\d{4}))?$/);
  if (!m) return { five: z.toUpperCase(), four: String(zip4 ?? "").trim() };
  return { five: m[1], four: m[2] ?? String(zip4 ?? "").trim() };
}

/**
 * Scope decision 6: a correction may be auto-accepted in batch only when it differs from the slip's
 * address by letter case / whitespace alone, or only by the ZIP gaining a +4, or both. Anything else
 * (a street number, "St" → "Street", punctuation, a split-out suite, city, state, ZIP5) → false.
 * `orig` is what was sent (street2 is always "" from order entry).
 */
export function autoAcceptCorrection(orig: AddressLike, std: AddressLike): boolean {
  if (norm(orig.street) !== norm(std.street)) return false;
  if (norm(orig.street2) !== norm(std.street2)) return false;
  if (norm(orig.city) !== norm(std.city)) return false;
  if (norm(orig.state) !== norm(std.state)) return false;
  const o = splitZip(orig.zip, orig.zip4);
  const s = splitZip(std.zip, std.zip4);
  if (o.five !== s.five) return false;
  // Unchanged +4, or the slip had none and the standardized one gained one.
  return o.four === s.four || o.four === "";
}
