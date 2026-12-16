// src/lib/orders/shipTo.ts — ord-dash-03
// Ship-to verification (Lob via POST /v2/api/address/validate, api-01), fail-open. Extracted
// behaviour-identical from OrderEntryForm's "── Ship-to verification" block so the form and the
// desk's batch upload share it. The form still asks the operator (AddressCorrectionModal); batch
// uses autoAcceptCorrection (scope decision 6, widened in ord-dash-05 to USPS abbreviations) instead.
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
    const vr = await fetch("/v2/api/address/validate", {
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

// ord-dash-05: USPS Publication 28 standard abbreviations. Whole tokens only; both sides are mapped,
// so "Street" and "ST" compare equal. The bare "#" stays its own token (never equated with STE/APT).
const USPS_SUFFIX: Record<string, string> = {
  STREET: "ST", AVENUE: "AVE", DRIVE: "DR", ROAD: "RD", BOULEVARD: "BLVD", LANE: "LN", COURT: "CT",
  CIRCLE: "CIR", PARKWAY: "PKWY", HIGHWAY: "HWY", PLACE: "PL", TERRACE: "TER", TRAIL: "TRL",
  SQUARE: "SQ", EXPRESSWAY: "EXPY", FREEWAY: "FWY", POINT: "PT", CROSSING: "XING", CENTER: "CTR",
  PLAZA: "PLZ", COVE: "CV", RUN: "RUN", WAY: "WAY", LOOP: "LOOP",
};
const USPS_DIRECTIONAL: Record<string, string> = {
  NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W",
  NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW",
};
const USPS_UNIT: Record<string, string> = {
  SUITE: "STE", APARTMENT: "APT", BUILDING: "BLDG", FLOOR: "FL", ROOM: "RM", DEPARTMENT: "DEPT", UNIT: "UNIT",
};
const USPS_TOKEN: Record<string, string> = { ...USPS_SUFFIX, ...USPS_DIRECTIONAL, ...USPS_UNIT };

/**
 * street + street2 as one normalized token list: uppercase, "." and "," dropped, "#" split into its
 * own token ("#4" and "# 4" → "#", "4"), whitespace collapsed, each token mapped through USPS_TOKEN.
 */
export function uspsStreetTokens(street: string | undefined, street2: string | undefined): string[] {
  return `${street ?? ""} ${street2 ?? ""}`
    .toUpperCase()
    .replace(/[.,]/g, "")
    .replace(/#/g, " # ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => USPS_TOKEN[t] ?? t);
}

/**
 * Scope decision 6 (widened by Steve 2026-11-30, ord-dash-05): a correction may be auto-accepted in
 * batch only when street + street2, joined and normalized (uspsStreetTokens), are the same token list
 * — so case, whitespace, "." / ",", standard USPS suffix / directional / unit abbreviations and a
 * suite moving between street and street2 don't count — city and state are equal (case-insensitive,
 * trimmed), ZIP5 is equal, and the +4 is unchanged or newly added. Anything else (a house number or
 * street name change, a token added or removed such as a new unit, "#" → "STE", city, state, ZIP5) →
 * false. `orig` is what was sent (street2 is always "" from order entry).
 */
export function autoAcceptCorrection(orig: AddressLike, std: AddressLike): boolean {
  const a = uspsStreetTokens(orig.street, orig.street2);
  const b = uspsStreetTokens(std.street, std.street2);
  if (a.length !== b.length || a.some((t, i) => t !== b[i])) return false;
  if (norm(orig.city) !== norm(std.city)) return false;
  if (norm(orig.state) !== norm(std.state)) return false;
  const o = splitZip(orig.zip, orig.zip4);
  const s = splitZip(std.zip, std.zip4);
  if (o.five !== s.five) return false;
  // Unchanged +4, or the slip had none and the standardized one gained one.
  return o.four === s.four || o.four === "";
}
