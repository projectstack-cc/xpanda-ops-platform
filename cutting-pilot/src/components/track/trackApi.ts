"use client";
// src/components/track/trackApi.ts — trk-02
// One send for pickup / delivery. Network error, 5xx, 408 and 429 → "retry" (keep the queued copy, try again on
// `online` and every 20 s); any other non-ok → "error" (a real problem the driver must see); ok → "ok".
export type SendOutcome =
  | { kind: "ok"; body: Record<string, any> }
  | { kind: "retry" }
  | { kind: "error"; status: number; message: string };

export function trackUrl(token: string, suffix = ""): string {
  return `/v2/api/public/track/${encodeURIComponent(token)}${suffix}`;
}

export async function postTrack(token: string, suffix: string, body?: unknown): Promise<SendOutcome> {
  let res: Response;
  try {
    res = await fetch(trackUrl(token, suffix), {
      method: "POST",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
  } catch {
    return { kind: "retry" };
  }
  if (res.status >= 500 || res.status === 408 || res.status === 429) return { kind: "retry" };
  let json: Record<string, any> = {};
  try {
    json = await res.json();
  } catch {
    if (!res.ok) return { kind: "error", status: res.status, message: `HTTP ${res.status}` };
  }
  if (!res.ok || !json.ok) return { kind: "error", status: res.status, message: String(json.error || `HTTP ${res.status}`) };
  return { kind: "ok", body: json };
}

export type LookupOutcome =
  | { kind: "ok"; body: TrackLookup }
  | { kind: "invalid" }
  | { kind: "network" };

export interface TrackLookup {
  ok: true;
  stage: "issued" | "in_transit" | "delivered";
  bol_number: string | null;
  load_number?: number | null;
  load_count?: number | null;
  is_customer_pickup?: boolean;
  ship_to?: { company: string; attention: string; street: string; street2: string; city: string; state: string; zip: string };
  contact_info?: string;
  delivery_time?: string;
  special_instructions?: string;
  commodity_description?: string;
  carrier_name?: string;
  trailer_no?: string;
  maps?: { apple: string; google: string };
  zones?: { label: string; pieces: number }[] | null;
  pdf?: Record<string, unknown>;
  signed_copy_until?: string | null;
}

export async function lookupTrack(token: string): Promise<LookupOutcome> {
  let res: Response;
  try {
    res = await fetch(trackUrl(token), { cache: "no-store" });
  } catch {
    return { kind: "network" };
  }
  if (res.status === 404 || res.status === 400) return { kind: "invalid" };
  if (!res.ok) return { kind: "network" };
  try {
    const json = await res.json();
    return json && json.ok ? { kind: "ok", body: json as TrackLookup } : { kind: "invalid" };
  } catch {
    return { kind: "network" };
  }
}

/** Phone numbers in free text → tel: targets (digits, leading + kept). */
export function phoneLinks(text: string | null | undefined): { label: string; href: string }[] {
  const out: { label: string; href: string }[] = [];
  const re = /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text || "")) !== null) {
    const label = m[0].trim();
    const digits = label.replace(/[^\d+]/g, "");
    if (!out.some((o) => o.href === `tel:${digits}`)) out.push({ label, href: `tel:${digits}` });
  }
  return out;
}
