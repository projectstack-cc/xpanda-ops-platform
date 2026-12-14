// src/lib/logistics/driverTrack.ts — trk-01
// The driver QR flow (/track/<token> → /v2/track/<token>): token lookup, pickup and delivery, ported 1:1 from
// legacy `_worker.js/routes/public.js` (handleApiPublicBolLookup / BolPickup / BolDelivery). Keep the stage rules,
// the P170 assignment match, the job-level "every non-archived load reached X" flip, the activity_log text and the
// push types identical to legacy while both exist. The legacy routes stay live for Carrier View's upload.
//
// What v2 adds: one `delivery_reports` row per BOL (per load), so a refused / damaged earlier trailer on a
// multi-load order is kept (legacy writes accepted/damage on `shipments` for the last load only), damage photos,
// the `loading.delivery_issue` push on every load with an issue, and an atomic delivery (R2 puts, then one
// DB.batch whose writes are all gated on this request's delivery_reports insert, so a retry or a race can't
// double-write).
//
// Pure helpers first (selfchecked in driverTrack.selfcheck.ts), then the D1 functions the routes call.
import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { logActivity } from "@/lib/activityLog";
import { dispatchNotification, type PushEnv } from "@/lib/push";

// ---------------------------------------------------------------- types

export type TrackStage = "issued" | "in_transit" | "delivered";
export type Accepted = "yes" | "no" | "partial";

export interface ShipTo {
  company: string;
  attention: string;
  street: string;
  street2: string;
  city: string;
  state: string;
  zip: string;
}

export interface TrackZone {
  label: string;
  pieces: number;
}

/** The BolRecord fields bolShared.ts `generatePdf` reads, so the page can render + stamp the signed copy (as
 * legacy did from its `SELECT *`). Never the token, ids, R2 keys or signed-photo fields. */
export const PDF_FIELDS = [
  "bol_number", "date", "delivery_time", "trailer_stop", "carrier_name", "trailer_no",
  "ship_to_company", "ship_to_attention", "ship_to_street", "ship_to_street2", "ship_to_city", "ship_to_state",
  "ship_to_zip", "contact_info", "po_number", "commodity_description", "special_instructions", "is_scrap_pickup",
  "siplast", "shipper_name", "render_overrides",
] as const;

export interface DeliveryPayload {
  accepted: Accepted;
  damages: boolean;
  damage_notes: string | null;
  additional_info: string | null;
  signed_photo_base64: string;
  signed_pdf_base64: string;
  damage_photos_base64: string[];
}

// ---------------------------------------------------------------- pure rules

/** Legacy: token must be a string of length ≥ 8 before any lookup. */
export function tokenLooksValid(token: string | null | undefined): token is string {
  return typeof token === "string" && token.length >= 8;
}

/** P170 match, as legacy does it: a BOL with a load_number matches that load's non-archived assignment;
 * a BOL without one matches the job's (first) non-archived assignment. */
export function assignmentMatch(loadNumber: number | null): { where: string; byLoad: boolean } {
  return loadNumber != null
    ? { where: "job_id = ? AND load_number = ? AND loading_status != 'archived'", byLoad: true }
    : { where: "job_id = ? AND loading_status != 'archived'", byLoad: false };
}

/** Stage: the matched assignment's status if there is one, else the job's newest shipment status. */
export function resolveStage(assignmentStatus: string | null | undefined, shipmentStatus: string | null | undefined): TrackStage {
  if (assignmentStatus != null) {
    if (assignmentStatus === "delivered") return "delivered";
    if (assignmentStatus === "in_transit") return "in_transit";
    return "issued";
  }
  if (shipmentStatus === "delivered") return "delivered";
  if (shipmentStatus === "in_transit") return "in_transit";
  return "issued";
}

/** P445: customer pickup = jobs.method, lower-cased, equals "customer pickup". */
export function isCustomerPickupMethod(method: string | null | undefined): boolean {
  return (method || "").toLowerCase() === "customer pickup";
}

/** A delivery issue: refused, partial, or damaged. trk-03's "open" issue adds `ack_at IS NULL`. */
export function isDeliveryIssue(r: { accepted: string; damages: boolean | number }): boolean {
  return r.accepted !== "yes" || Number(r.damages) === 1 || r.damages === true;
}
export const DELIVERY_ISSUE_SQL = "(accepted <> 'yes' OR damages = 1)";

// trk-03: an OPEN delivery issue = an issue nobody has acknowledged. The ONE place this rule lives: the logistics
// list chip, the panel's Acknowledge, and the manager home all use these two. `a` is a table alias with its dot
// ("dr."), or "" for an unaliased delivery_reports.
export function openDeliveryIssueSql(a = ""): string {
  return `(${a}accepted <> 'yes' OR ${a}damages = 1) AND ${a}ack_at IS NULL`;
}
export function isOpenDeliveryIssue(r: { accepted: string; damages: boolean | number; ack_at: string | null | undefined }): boolean {
  return isDeliveryIssue(r) && !r.ack_at;
}

/** trk-03: "Refused", "Partial · Damaged", "Damaged", or "Accepted" for a clean delivery. */
export function deliveryOutcomeLabel(r: { accepted: string; damages: boolean | number }): string {
  const w = issueWords(r);
  if (w.length === 0) return "Accepted";
  return w.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" · ");
}

/** trk-03: the damage photos' URLs (`/v2/api/delivery-reports/:id/photo/:n`, n from 1). R2 keys never leave the server. */
export function damagePhotoUrls(reportId: string, keysJson: string | null | undefined): string[] {
  let keys: unknown = [];
  try {
    keys = keysJson ? JSON.parse(keysJson) : [];
  } catch {
    keys = [];
  }
  const n = Array.isArray(keys) ? keys.filter((k) => typeof k === "string").length : 0;
  return Array.from({ length: n }, (_, i) => `/v2/api/delivery-reports/${encodeURIComponent(reportId)}/photo/${i + 1}`);
}

/** trk-03: the R2 key of damage photo `n` (from 1), or null. */
export function damagePhotoKey(keysJson: string | null | undefined, n: number): string | null {
  try {
    const keys = keysJson ? JSON.parse(keysJson) : [];
    if (!Array.isArray(keys) || !Number.isInteger(n) || n < 1 || n > keys.length) return null;
    return typeof keys[n - 1] === "string" ? keys[n - 1] : null;
  } catch {
    return null;
  }
}

/** "refused" / "partial" / "damaged", combined ("partial, damaged"). Empty for a clean delivery. */
export function issueWords(r: { accepted: string; damages: boolean | number }): string[] {
  const out: string[] = [];
  if (r.accepted === "no") out.push("refused");
  else if (r.accepted === "partial") out.push("partial");
  if (Number(r.damages) === 1 || r.damages === true) out.push("damaged");
  return out;
}

export function oneLineAddress(s: Pick<ShipTo, "street" | "street2" | "city" | "state" | "zip">): string {
  const stateZip = [s.state, s.zip].map((v) => (v || "").trim()).filter(Boolean).join(" ");
  return [s.street, s.street2, s.city, stateZip].map((v) => (v || "").trim()).filter(Boolean).join(", ");
}

export function mapsUrls(s: Pick<ShipTo, "street" | "street2" | "city" | "state" | "zip">): { apple: string; google: string } {
  const a = encodeURIComponent(oneLineAddress(s));
  return {
    apple: `https://maps.apple.com/?daddr=${a}`,
    google: `https://www.google.com/maps/dir/?api=1&destination=${a}`,
  };
}

/** This load's zones, from the BOL's own snapshot (render_overrides.zoneColumns.zoneData, written when the BOL was
 * generated from a zoned truck), in the order the BOL prints them (offloadSeq ascending, buildZoneColumns' sort).
 * null when the order isn't zoned or the BOL has no snapshot (older BOLs, legacy-generated) — never re-derived. */
export function zonesFromOverrides(renderOverrides: unknown, zonesEnabled: boolean): TrackZone[] | null {
  if (!zonesEnabled) return null;
  let o: unknown = renderOverrides;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o);
    } catch {
      return null;
    }
  }
  const data = (o as { zoneColumns?: { zoneData?: unknown } } | null)?.zoneColumns?.zoneData;
  if (!Array.isArray(data) || data.length === 0) return null;
  const segs = data.filter((z): z is Record<string, unknown> => !!z && typeof z === "object" && typeof (z as { label?: unknown }).label === "string");
  if (segs.length === 0) return null;
  const seq = (z: Record<string, unknown>) => {
    const n = z.offloadSeq == null ? NaN : Number(z.offloadSeq);
    return Number.isFinite(n) ? n : Infinity;
  };
  return [...segs]
    .sort((a, b) => seq(a) - seq(b))
    .map((z) => {
      let pieces = Number(z.pieces);
      if (!Number.isFinite(pieces)) {
        const br = z.skuBreakdown && typeof z.skuBreakdown === "object" ? Object.values(z.skuBreakdown as Record<string, { pieces?: unknown }>) : [];
        pieces = br.reduce((n, e) => n + (Number(e?.pieces) || 0), 0);
      }
      return { label: String(z.label), pieces };
    });
}

/** The signed copy can be downloaded for 24 h after delivery; null when there's no signed PDF. */
export function signedCopyUntil(deliveredAt: string | null | undefined, hasSignedPdf: boolean): string | null {
  if (!hasSignedPdf || !deliveredAt) return null;
  const t = Date.parse(deliveredAt.includes("T") ? deliveredAt : deliveredAt.replace(" ", "T") + "Z");
  if (!Number.isFinite(t)) return null;
  return new Date(t + 24 * 3600 * 1000).toISOString();
}

export const MAX_B64 = 3 * 1024 * 1024; // legacy cap (~2.2 MB decoded)
export const MAX_DAMAGE_PHOTOS = 4;

export type ValidateResult =
  | { ok: true; value: DeliveryPayload }
  | { ok: false; status: 400 | 413; error: string };

/** Validates the delivery POST body. Caps are on the base64 string length (legacy's rule). */
export function validateDeliveryPayload(raw: unknown): ValidateResult {
  if (!raw || typeof raw !== "object") return { ok: false, status: 400, error: "Invalid JSON" };
  const p = raw as Record<string, unknown>;
  const accepted = p.accepted;
  if (accepted !== "yes" && accepted !== "no" && accepted !== "partial") {
    return { ok: false, status: 400, error: "accepted must be yes|no|partial" };
  }
  const damages = p.damages === true;
  const photo = typeof p.signed_photo_base64 === "string" ? p.signed_photo_base64 : "";
  if (photo.length < 100) return { ok: false, status: 400, error: "signed_photo_base64 is required" };
  if (photo.length > MAX_B64) return { ok: false, status: 413, error: "Photo too large; please retake." };
  const pdf = typeof p.signed_pdf_base64 === "string" ? p.signed_pdf_base64 : "";
  if (pdf.length < 100) return { ok: false, status: 400, error: "signed_pdf_base64 is required" };
  if (pdf.length > MAX_B64) return { ok: false, status: 413, error: "Signed BOL too large." };
  const rawDamage = p.damage_photos_base64 == null ? [] : p.damage_photos_base64;
  if (!Array.isArray(rawDamage) || rawDamage.some((d) => typeof d !== "string" || d.length < 100)) {
    return { ok: false, status: 400, error: "damage_photos_base64 must be a list of photos" };
  }
  const damagePhotos = rawDamage as string[];
  if (damagePhotos.length > MAX_DAMAGE_PHOTOS) return { ok: false, status: 400, error: `At most ${MAX_DAMAGE_PHOTOS} damage photos.` };
  if (damagePhotos.length > 0 && !damages && accepted === "yes") {
    return { ok: false, status: 400, error: "Damage photos are only for a damaged, partial or refused delivery." };
  }
  if (damagePhotos.some((d) => d.length > MAX_B64)) return { ok: false, status: 413, error: "Damage photo too large; please retake." };
  return {
    ok: true,
    value: {
      accepted,
      damages,
      damage_notes: damages ? String(p.damage_notes ?? "").slice(0, 2000) : null,
      additional_info: p.additional_info != null ? String(p.additional_info).slice(0, 2000) : null,
      signed_photo_base64: photo,
      signed_pdf_base64: pdf,
      damage_photos_base64: damagePhotos,
    },
  };
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------- D1

interface BolRow {
  id: string;
  job_id: string | null;
  bol_number: string | null;
  load_number: number | null;
  load_count: number | null;
  [k: string]: unknown;
}

async function bolByToken(db: D1Database, token: string): Promise<BolRow | null> {
  return (await db.prepare("SELECT * FROM bols WHERE access_token = ?").bind(token).first<BolRow>()) ?? null;
}

async function matchedAssignment(db: D1Database, bol: BolRow, cols: string) {
  if (!bol.job_id) return null;
  const m = assignmentMatch(bol.load_number);
  const stmt = db.prepare(`SELECT ${cols} FROM loading_assignments WHERE ${m.where}`);
  return (await (m.byLoad ? stmt.bind(bol.job_id, bol.load_number) : stmt.bind(bol.job_id)).first<Record<string, any>>()) ?? null;
}

async function newestShipment(db: D1Database, jobId: string | null) {
  if (!jobId) return null;
  return (await db
    .prepare("SELECT id, status FROM shipments WHERE job_id = ? ORDER BY created_at DESC LIMIT 1")
    .bind(jobId)
    .first<{ id: string; status: string }>()) ?? null;
}

const s = (v: unknown) => (v == null ? "" : String(v));

export type LookupResult =
  | { found: false }
  | { found: true; body: Record<string, unknown> };

export async function lookup(db: D1Database, token: string): Promise<LookupResult> {
  const bol = await bolByToken(db, token);
  if (!bol) return { found: false };

  const a = await matchedAssignment(db, bol, "loading_status");
  const ship = a ? null : await newestShipment(db, bol.job_id);
  const stage = resolveStage(a ? a.loading_status : null, ship?.status);

  if (stage === "delivered") {
    const doc = await db
      .prepare("SELECT created_at FROM bol_documents WHERE bol_id = ? AND doc_type = 'original_signed' ORDER BY created_at DESC LIMIT 1")
      .bind(bol.id)
      .first<{ created_at: string }>();
    const rep = await db.prepare("SELECT created_at FROM delivery_reports WHERE bol_id = ?").bind(bol.id).first<{ created_at: string }>();
    const deliveredAt = rep?.created_at ?? (bol.signed_bol_uploaded_at as string | null) ?? doc?.created_at ?? null;
    return {
      found: true,
      body: { ok: true, stage, bol_number: bol.bol_number, signed_copy_until: signedCopyUntil(deliveredAt, !!doc) },
    };
  }

  let method: string | null = null;
  let zonesEnabled = false;
  if (bol.job_id) {
    const job = await db.prepare("SELECT method, offload_zones_enabled FROM jobs WHERE id = ?").bind(bol.job_id).first<{ method: string | null; offload_zones_enabled: number | null }>();
    method = job?.method ?? null;
    zonesEnabled = !!Number(job?.offload_zones_enabled ?? 0);
  }
  const shipTo: ShipTo = {
    company: s(bol.ship_to_company),
    attention: s(bol.ship_to_attention),
    street: s(bol.ship_to_street),
    street2: s(bol.ship_to_street2),
    city: s(bol.ship_to_city),
    state: s(bol.ship_to_state),
    zip: s(bol.ship_to_zip),
  };
  const pdf: Record<string, unknown> = {};
  for (const k of PDF_FIELDS) pdf[k] = bol[k] ?? null;

  return {
    found: true,
    body: {
      ok: true,
      stage,
      bol_number: bol.bol_number,
      load_number: bol.load_number,
      load_count: bol.load_count,
      is_customer_pickup: isCustomerPickupMethod(method),
      ship_to: shipTo,
      contact_info: s(bol.contact_info),
      delivery_time: s(bol.delivery_time),
      special_instructions: s(bol.special_instructions),
      commodity_description: s(bol.commodity_description),
      carrier_name: s(bol.carrier_name),
      trailer_no: s(bol.trailer_no),
      maps: mapsUrls(shipTo),
      zones: zonesFromOverrides(bol.render_overrides, zonesEnabled),
      pdf,
    },
  };
}

export type ActionResult = { status: number; body: Record<string, unknown> };

/** Legacy handleApiPublicBolPickup, ported. */
export async function confirmPickup(db: D1Database, env: PushEnv, token: string): Promise<ActionResult> {
  const bol = await bolByToken(db, token);
  if (!bol) return { status: 404, body: { ok: false, error: "expired_or_invalid" } };
  const shipment = await newestShipment(db, bol.job_id);
  if (!shipment) return { status: 404, body: { ok: false, error: "no_shipment_linked" } };

  const matched = await matchedAssignment(db, bol, "id, loading_status, trailer_number");
  if (matched && (matched.loading_status === "in_transit" || matched.loading_status === "delivered")) {
    return { status: 200, body: { ok: true, stage: matched.loading_status, already: true } };
  }

  const now = new Date().toISOString();
  const m = assignmentMatch(bol.load_number);
  const upd = db.prepare(`UPDATE loading_assignments SET loading_status = 'in_transit', in_transit_at = ?, updated_at = ? WHERE ${m.where}`);
  await (m.byLoad ? upd.bind(now, now, bol.job_id, bol.load_number) : upd.bind(now, now, bol.job_id)).run();

  const remaining = await db
    .prepare("SELECT COUNT(*) AS remaining FROM loading_assignments WHERE job_id = ? AND loading_status NOT IN ('in_transit','delivered') AND loading_status != 'archived'")
    .bind(bol.job_id)
    .first<{ remaining: number }>();
  const isLastLoad = !remaining || remaining.remaining === 0;
  if (isLastLoad) {
    await db.prepare("UPDATE shipments SET status = 'in_transit', in_transit_at = ?, updated_at = ? WHERE id = ?").bind(now, now, shipment.id).run();
  }

  await logActivity(db, "pickup_confirmed", "shipment", shipment.id, `Pickup confirmed via driver QR — BOL #${bol.bol_number}`,
    { source: "driver_qr", bol_number: bol.bol_number }, null);

  try {
    const job = await db.prepare("SELECT customer, invoice_number FROM jobs WHERE id = ?").bind(bol.job_id).first<{ customer: string | null }>();
    const customerName = job?.customer || "shipment";
    const trailerNum = matched?.trailer_number || "";
    await dispatchNotification(db, env, "loading.in_transit", "In transit",
      `Trailer${trailerNum ? " " + trailerNum : ""} has departed — ${customerName}`, "shipment", shipment.id);
  } catch (e) {
    console.error("Push notification dispatch failed (pickup flow):", e);
  }

  return { status: 200, body: { ok: true, stage: "in_transit" } };
}

/** The driver delivery: legacy handleApiPublicBolDelivery (driver_qr path) + bol-document (original_signed) +
 * a delivery_reports row, in one request. R2 puts first, then one DB.batch. */
export async function recordDelivery(
  db: D1Database,
  r2: R2Bucket,
  env: PushEnv,
  token: string,
  p: DeliveryPayload
): Promise<ActionResult> {
  const bol = await bolByToken(db, token);
  if (!bol) return { status: 404, body: { ok: false, error: "expired_or_invalid" } };
  const shipment = await newestShipment(db, bol.job_id);
  if (!shipment) return { status: 404, body: { ok: false, error: "no_shipment_linked" } };

  const matched = await matchedAssignment(db, bol, "id, loading_status");
  const alreadyDelivered = matched ? matched.loading_status === "delivered" : shipment.status === "delivered";
  if (alreadyDelivered) return { status: 200, body: { ok: true, stage: "delivered", already: true } };
  const notInTransit = matched ? matched.loading_status !== "in_transit" : shipment.status !== "in_transit";
  if (notInTransit) return { status: 409, body: { ok: false, error: "shipment must be in_transit before delivery" } };

  // 1. R2
  const ts = Date.now();
  const photoKey = `signed-bols/${bol.id}/${ts}.jpg`;
  const pdfKey = `signed-bols/${bol.id}/original_signed-${ts}.pdf`;
  const damageKeys = p.damage_photos_base64.map((_, i) => `signed-bols/${bol.id}/damage-${ts}-${i + 1}.jpg`);
  try {
    await r2.put(photoKey, base64ToBytes(p.signed_photo_base64), { httpMetadata: { contentType: "image/jpeg" } });
    await r2.put(pdfKey, base64ToBytes(p.signed_pdf_base64), { httpMetadata: { contentType: "application/pdf" } });
    for (let i = 0; i < damageKeys.length; i++) {
      await r2.put(damageKeys[i], base64ToBytes(p.damage_photos_base64[i]), { httpMetadata: { contentType: "image/jpeg" } });
    }
  } catch (e) {
    return { status: 500, body: { ok: false, error: "photo_upload_failed", detail: String((e as Error)?.message || e) } };
  }

  // 2. One batch. The delivery_reports insert goes first; every other write is gated on THIS request's row
  // existing (`EXISTS … id = reportId`), so a concurrent duplicate whose insert was ignored writes nothing.
  const now = new Date().toISOString();
  const reportId = crypto.randomUUID();
  const mine = "EXISTS (SELECT 1 FROM delivery_reports WHERE id = ?)";
  const m = assignmentMatch(bol.load_number);
  const updA = db.prepare(
    `UPDATE loading_assignments SET loading_status = 'delivered', delivered_at = ?, in_transit_at = COALESCE(in_transit_at, ?), updated_at = ? WHERE ${m.where} AND ${mine}`
  );
  const stmts = [
    db.prepare(
      `INSERT OR IGNORE INTO delivery_reports (id, bol_id, job_id, load_number, source, accepted, damages, damage_notes, additional_info, damage_photo_keys, created_at)
       VALUES (?, ?, ?, ?, 'driver_qr', ?, ?, ?, ?, ?, ?)`
    ).bind(reportId, bol.id, bol.job_id, bol.load_number, p.accepted, p.damages ? 1 : 0, p.damage_notes, p.additional_info,
      damageKeys.length ? JSON.stringify(damageKeys) : null, now),
    db.prepare(`INSERT INTO bol_documents (id, bol_id, doc_type, r2_key, created_at) SELECT ?, ?, 'original_signed', ?, ? WHERE ${mine}`)
      .bind(crypto.randomUUID(), bol.id, pdfKey, now, reportId),
    m.byLoad ? updA.bind(now, now, now, bol.job_id, bol.load_number, reportId) : updA.bind(now, now, now, bol.job_id, reportId),
    db.prepare(
      `UPDATE bols SET signed_bol_photo_key = ?, signed_bol_uploaded_at = ?, signed_bol_additional_info = COALESCE(?, signed_bol_additional_info) WHERE id = ? AND ${mine}`
    ).bind(photoKey, now, p.additional_info, bol.id, reportId),
    // Job-level flip only once every non-archived assignment is delivered (zero counts as complete) — evaluated
    // after the assignment update above, inside the same batch.
    db.prepare(
      `UPDATE shipments SET status = 'delivered', delivered_at = ?, delivery_accepted = ?, delivery_damages = ?, delivery_damage_notes = ?,
         delivery_recorded_at = ?, delivery_source = 'driver_qr', updated_at = ?
       WHERE id = ? AND ${mine}
         AND NOT EXISTS (SELECT 1 FROM loading_assignments WHERE job_id = ? AND loading_status NOT IN ('delivered') AND loading_status != 'archived')`
    ).bind(now, p.accepted, p.damages ? 1 : 0, p.damage_notes, now, now, shipment.id, reportId, bol.job_id),
  ];
  const results = await db.batch(stmts);
  if (!results[0]?.meta?.changes) {
    // A concurrent request recorded this delivery first; nothing of ours was written (R2 objects are orphans).
    return { status: 200, body: { ok: true, stage: "delivered", already: true } };
  }
  const isLastLoad = (results[4]?.meta?.changes ?? 0) > 0;

  await logActivity(db, "delivery_completed", "shipment", shipment.id, `Delivery completed via driver QR — BOL #${bol.bol_number}`,
    { source: "driver_qr", bol_number: bol.bol_number, accepted: p.accepted, damages: p.damages, photo_key: photoKey,
      load_number: bol.load_number, delivery_report_id: reportId }, null);

  let job: { customer: string | null; invoice_number: string | null } | null = null;
  try {
    job = await db.prepare("SELECT customer, invoice_number FROM jobs WHERE id = ?").bind(bol.job_id).first();
  } catch {
    job = null;
  }
  const customerName = job?.customer || "shipment";
  const invNum = job?.invoice_number || "";

  if (isLastLoad) {
    try {
      await dispatchNotification(db, env, "loading.delivered", "Delivery completed",
        `Delivery confirmed by driver — ${customerName}${invNum ? " (INV# " + invNum + ")" : ""}. Signed BOL is available to view.`,
        "shipment", shipment.id);
    } catch (e) {
      console.error("Push notification dispatch failed (delivery flow):", e);
    }
  }
  if (isDeliveryIssue(p)) {
    try {
      const words = issueWords(p);
      const what = words.join(", ");
      const loadPart = bol.load_number != null && bol.load_count ? ` · load ${bol.load_number} of ${bol.load_count}` : "";
      await dispatchNotification(db, env, "loading.delivery_issue", `Delivery problem — INV ${invNum || "—"}`,
        `${what.charAt(0).toUpperCase() + what.slice(1)} — ${customerName}${loadPart}`, "shipment", shipment.id);
    } catch (e) {
      console.error("Push notification dispatch failed (delivery issue):", e);
    }
  }

  return { status: 200, body: { ok: true, stage: "delivered" } };
}

/** The newest original_signed PDF for the token's BOL, while signed_copy_until hasn't passed. */
export async function signedCopy(
  db: D1Database,
  token: string,
  nowMs: number
): Promise<{ ok: true; key: string; bolNumber: string } | { ok: false; error: "expired_or_invalid" | "not_found" | "expired" }> {
  const bol = await db.prepare("SELECT id, bol_number, signed_bol_uploaded_at FROM bols WHERE access_token = ?").bind(token)
    .first<{ id: string; bol_number: string | null; signed_bol_uploaded_at: string | null }>();
  if (!bol) return { ok: false, error: "expired_or_invalid" };
  const doc = await db
    .prepare("SELECT r2_key, created_at FROM bol_documents WHERE bol_id = ? AND doc_type = 'original_signed' ORDER BY created_at DESC LIMIT 1")
    .bind(bol.id)
    .first<{ r2_key: string; created_at: string }>();
  if (!doc) return { ok: false, error: "not_found" };
  const rep = await db.prepare("SELECT created_at FROM delivery_reports WHERE bol_id = ?").bind(bol.id).first<{ created_at: string }>();
  const until = signedCopyUntil(rep?.created_at ?? bol.signed_bol_uploaded_at ?? doc.created_at, true);
  if (!until || Date.parse(until) <= nowMs) return { ok: false, error: "expired" };
  return { ok: true, key: doc.r2_key, bolNumber: bol.bol_number || "" };
}
