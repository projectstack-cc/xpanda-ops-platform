// src/app/api/address/validate/route.ts  →  POST /v2/api/address/validate
// api-01: 1:1 port of legacy handleApiAddressValidate (_worker.js/routes/jobs.js) — Lob US
// Verifications (CASS standardize). Never blocks entry: a Lob failure returns status 'unverifiable'.
// LOB_API_KEY is a secret on the v2 Worker (same value as the legacy Pages project's).
// Gated on `jobs` (middleware PERMISSION_MAP, mirrors legacy API_PERMISSION_MAP /^\/api\/address/).
import { NextResponse, type NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { logActivity } from "@/lib/activityLog";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const { env } = await getCloudflareContext();
  const LOB_API_KEY: string | undefined = (env as any).LOB_API_KEY;
  if (!LOB_API_KEY) return json({ ok: false, error: "LOB_API_KEY not configured" }, 500);

  let payload: any;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "Invalid JSON" }, 400); }

  const street  = String(payload.street  || "").trim();
  const street2 = String(payload.street2 || "").trim();
  const city    = String(payload.city    || "").trim();
  const state   = String(payload.state   || "").trim();
  const zip     = String(payload.zip     || "").trim();
  const db      = (env as any).DB;

  let status: string;
  let standardized: Record<string, string> | null = null;
  let deliverability: string | null = null;
  let reason: string | null = null;
  let errorDetail: string | null = null;

  const keyMode = LOB_API_KEY.startsWith("test_") ? "test"
    : LOB_API_KEY.startsWith("live_") ? "live"
    : "unknown";

  try {
    const form = new URLSearchParams();
    form.set("primary_line", street);
    if (street2) form.set("secondary_line", street2);
    form.set("city", city);
    form.set("state", state);
    form.set("zip_code", zip);

    const resp = await fetch("https://api.lob.com/v1/us_verifications", {
      method: "POST",
      headers: {
        Authorization:  `Basic ${btoa(LOB_API_KEY + ":")}`,
        Accept:         "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });

    if (!resp.ok) throw new Error(`Lob ${resp.status}: ${await resp.text()}`);

    const lob: any = await resp.json();
    deliverability = lob.deliverability;

    if (deliverability === "undeliverable" || deliverability === "no_match") {
      status = "unverifiable";
    } else {
      const components = lob.components || {};
      standardized = {
        street:  lob.primary_line   || "",
        street2: lob.secondary_line || "",
        city:    components.city            || "",
        state:   components.state           || "",
        zip:     components.zip_code        || "",
        zip4:    components.zip_code_plus_4 || "",
      };
      const norm = (s: unknown) => String(s || "").trim().toLowerCase();
      const isExact =
        norm(standardized.street)  === norm(street)  &&
        norm(standardized.street2) === norm(street2) &&
        norm(standardized.city)    === norm(city)    &&
        norm(standardized.state)   === norm(state)   &&
        norm(standardized.zip)     === norm(zip);
      status = isExact ? "verified" : "corrected";
    }
  } catch (e: any) {
    console.error("Address validation (Lob) error — never blocks entry:", String(e?.message || e));
    status = "unverifiable";
    reason = "lob_error";
    errorDetail = String(e?.message || e).slice(0, 500);
  }

  if (db) {
    await logActivity(db, "validate", "address", "", `Address ${status}`,
      { city, state, zip, deliverability, reason, key_mode: keyMode, error_detail: errorDetail },
      request.headers.get("X-User-Id") || null);
  }

  return json({ ok: true, data: { status, standardized, deliverability, reason, error_detail: errorDetail, key_mode: keyMode } });
}
