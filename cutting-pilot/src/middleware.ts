// src/middleware.ts
// The strangler gate for the v2 surface. Runs on every /v2/* request,
// reads the shared xpanda_session cookie, validates against the shared D1, and enforces
// a per-path permission key (mirrors the legacy PATH_PERMISSION_MAP/API_PERMISSION_MAP in
// _worker.js/lib/core.js — one permission key per feature, not one blanket key for all of /v2).
//
// In production (workerd): getCloudflareContext() returns real D1/R2 bindings.
// In `next dev`: the edge runtime can't load wrangler via dynamic import, so the
// try/catch passes through — auth is validated at the Worker layer, not next dev.
//
// Unauthenticated page  → redirect to the LEGACY login (cross-app, same host).
// Unauthenticated API   → 401. Forbidden → 403 (api) / legacy home (page).
// On success, injects X-User-* headers so route handlers/pages read identity cheaply,
// exactly like the legacy worker does.

import { NextResponse, type NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { validateSession, hasPermission, SessionLookupError } from "@/lib/session";

// First matching prefix wins. A path with no match falls through with no permission gate
// (still session-gated above) — same as an un-mapped path in the legacy PATH_PERMISSION_MAP.
const PERMISSION_MAP: Array<{ prefix: string; keys: string[] }> = [
  // home-02: the manager home's live panels. Only this exact API is mapped — /v2 and /v2/api/home/me stay
  // unmapped (signed-in only); never add a /v2 or /v2/api/home prefix (every v2 route starts with /v2).
  { prefix: "/v2/api/home/manager", keys: ["home.manager"] },
  // admin-02 — v2 Admin. Page: either key (Parts tab is open to manufacturing.calculators, as legacy
  // /api/parts is). API: `admin`; real-admin-only routes also self-check X-User-Is-Real-Admin
  // (lib/admin/guard.ts). Parts use /v2/api/parts (api-01) — no /v2/api/admin parts route.
  { prefix: "/v2/admin", keys: ["admin", "manufacturing.calculators"] },
  { prefix: "/v2/api/admin", keys: ["admin"] },
  // api-01: ports of legacy /api/parts, /api/load-builder-skus (GET), /api/address/validate — keys mirror
  // legacy API_PERMISSION_MAP (_worker.js/lib/core.js) exactly. /v2/api/assignable-users deliberately has
  // NO row (legacy has none: any signed-in user; the handler 405s anything but GET).
  { prefix: "/v2/api/parts", keys: ["manufacturing.calculators"] },
  { prefix: "/v2/api/load-builder-skus", keys: ["logistics.load-builder"] },
  { prefix: "/v2/api/address", keys: ["jobs"] },
  // Both schedule views read the same data API — EITHER key grants read access.
  // tasks-01: Daily Tasks. The TV read rides on the Schedule TV's keys (the wall display account has `schedule`);
  // everything else is tasks.manage (GET → view, mutations → edit). Admins always pass.
  { prefix: "/v2/api/tasks/board", keys: ["schedule", "schedule.desk", "tasks.manage"] },
  { prefix: "/v2/api/tasks", keys: ["tasks.manage"] },
  { prefix: "/v2/tasks", keys: ["tasks.manage"] },
  { prefix: "/v2/api/schedule-board", keys: ["schedule", "schedule.desk"] },
  // Desk page must come BEFORE the general /v2/schedule prefix (first match wins).
  { prefix: "/v2/schedule/desk", keys: ["schedule.desk"] },
  { prefix: "/v2/schedule", keys: ["schedule"] },
  { prefix: "/v2/api/loading-board", keys: ["logistics.loading.tv"] },
  { prefix: "/v2/loading", keys: ["logistics.loading.tv"] },
  { prefix: "/v2/api/cutting/manage", keys: ["manufacturing.cutting.manage"] },
  { prefix: "/v2/api/cutting/kick", keys: ["manufacturing.cutting.override"] },
  { prefix: "/v2/api/cutting", keys: ["manufacturing.cutting"] },
  { prefix: "/v2/cutting", keys: ["manufacturing.cutting"] },
  { prefix: "/v2/api/board", keys: ["jobs"] },
  { prefix: "/v2/board", keys: ["jobs"] },
  { prefix: "/v2/api/orders", keys: ["orders"] },
  { prefix: "/v2/orders", keys: ["orders"] },
  { prefix: "/v2/api/notes/mark-viewed", keys: ["notes.manage"] },
  { prefix: "/v2/api/notes", keys: ["notes"] },
  { prefix: "/v2/notes", keys: ["notes"] },
  // chat-02: Floor chat. Admin API = real admin (routes also self-check requireRealAdmin).
  { prefix: "/v2/api/chat/admin", keys: ["admin"] },
  { prefix: "/v2/api/chat", keys: ["chat"] },
  { prefix: "/v2/chat", keys: ["chat"] },
  { prefix: "/v2/api/blocks", keys: ["manufacturing.blocks"] },
  // marina-01: Marina Foam inspection (/v2/qc/marina) — its own key, ABOVE the general qc rows (first match
  // wins), so `qc` alone does not open it. GET→view, mutate→edit. Admins always pass.
  { prefix: "/v2/api/qc/marina", keys: ["qc.marina"] },
  { prefix: "/v2/qc/marina", keys: ["qc.marina"] },
  // qc-01: v2 QC board (/v2/qc) — legacy's own `qc` key (PATH_PERMISSION_MAP /^\/qc\//). GET→view, mutate→edit.
  { prefix: "/v2/api/qc", keys: ["qc"] },
  { prefix: "/v2/qc", keys: ["qc"] },
  // blk-01: v2 Block Calculator — legacy's own key (manufacturing.calculators), ABOVE /v2/blocks (first match wins).
  { prefix: "/v2/blocks/calculator", keys: ["manufacturing.calculators"] },
  { prefix: "/v2/blocks", keys: ["manufacturing.blocks"] },
  // rpt-01: v2 Reports (/v2/reports/*) — legacy's own `reports` key (PATH_PERMISSION_MAP /^\/reports\//).
  // Read-only surface: every route is GET (→ view).
  { prefix: "/v2/api/reports", keys: ["reports"] },
  { prefix: "/v2/reports", keys: ["reports"] },
  // saf-01: v2 Safety. Hub + block pages + own-record API on legacy's `safety` key; the training-records view
  // and its API on safety.manage (ABOVE the general rows — first match wins). Admins always pass.
  { prefix: "/v2/api/safety/manage", keys: ["safety.manage"] },
  { prefix: "/v2/safety/manage", keys: ["safety.manage"] },
  { prefix: "/v2/api/safety", keys: ["safety"] },
  { prefix: "/v2/safety", keys: ["safety"] },
  // lgx-roll-01: Invoice Analytics API (the only thing under /v2/api/logistics) opens with the dashboard.
  { prefix: "/v2/api/logistics", keys: ["logistics.dashboard"] },
  { prefix: "/v2/api/carrier", keys: ["logistics.carrier_view"] },
  { prefix: "/v2/carrier", keys: ["logistics.carrier_view"] },
  // prod-d-04 — Production TV: a wall display holding only production.tv reaches exactly the
  // dashboard endpoint + TV page. production.log users can open the TV too.
  { prefix: "/v2/api/production/dashboard", keys: ["production.tv", "production.log"] },
  { prefix: "/v2/production/tv", keys: ["production.tv", "production.log"] },
  { prefix: "/v2/api/production/manage", keys: ["production.manage"] },
  { prefix: "/v2/api/production", keys: ["production.log"] },
  // prod-d-03 — schedule editor is manager-only; must precede the general /v2/production line.
  { prefix: "/v2/production/schedule", keys: ["production.manage"] },
  { prefix: "/v2/production", keys: ["production.log"] },
  // Logistics v2 unit 2 (shipment dashboard). Keys mirror the legacy PATH/API_PERMISSION_MAP
  // in _worker.js/lib/core.js exactly (logistics.dashboard, logistics.bol, logistics.loading,
  // jobs) — no new permission keys introduced.
  { prefix: "/v2/api/bols", keys: ["logistics.bol"] },
  // bem-01: BOL Email Queue — logistics.bol (routes additionally require EDIT via X-User-Can-Edit-Bol).
  { prefix: "/v2/api/bol-email", keys: ["logistics.bol"] },
  // lb-ui-04: saved loads live under Load Builder -- gated the same way as its page below rather than
  // borrowing "logistics.bol" (a different sub-feature) or inventing a new key.
  // lbr-11: Load Builder is live (legacy retired); gated on logistics.load-builder.
  { prefix: "/v2/api/saved-loads", keys: ["logistics.load-builder"] },
  { prefix: "/v2/api/loading-assignments", keys: ["logistics.loading"] },
  { prefix: "/v2/api/loading-bays", keys: ["logistics.loading"] },
  { prefix: "/v2/api/loading-photos", keys: ["logistics.loading"] },
  // --- lgx-roll-01: /v2/logistics (dashboard) + /v2/logistics/invoice-analytics are LIVE and fall
  // through to the logistics.dashboard rule below. dock-04: /v2/logistics/loading is now LIVE too
  // (its dark line was deleted, so it falls to the logistics.loading rule below).
  // lbr-11: Load Builder is live (legacy retired); gated on logistics.load-builder. It must precede
  // the general /v2/logistics rule.
  { prefix: "/v2/logistics/load-builder", keys: ["logistics.load-builder"] },
  { prefix: "/v2/logistics/loading", keys: ["logistics.loading"] },
  // dock-10: dock tablet page, same audience as the dock board
  { prefix: "/v2/dock", keys: ["logistics.loading"] },
  // PXXX-c: PullJobModal's GET /v2/api/jobs?search= (and ShippingInfoModal's GET
  // /v2/api/jobs/:id from PXXX-b) both live under this same prefix as the pre-existing
  // /v2/api/jobs/:id lookup (BolGenerateModal), so they can't get their own more-specific rule --
  // a bare-prefix match is the finest grain this table supports. Widened to OR in
  // "logistics.loading" rather than repointing the key entirely: `keys` grants on ANY match
  // (see permissionKeysFor below), so this is additive and non-breaking for the existing "jobs"-
  // gated caller.
  { prefix: "/v2/api/qb", keys: ["jobs"] },
  { prefix: "/v2/api/jobs", keys: ["jobs", "logistics.loading"] },
  { prefix: "/v2/api/shipments", keys: ["logistics.dashboard"] },
  // trk-03: delivery-report damage photos (GET, view) and Acknowledge (POST, edit) — same key as the shipment detail.
  { prefix: "/v2/api/delivery-reports", keys: ["logistics.dashboard"] },
  { prefix: "/v2/logistics/bol-email", keys: ["logistics.bol"] },
  { prefix: "/v2/logistics", keys: ["logistics.dashboard"] },
];

// saf-01: self-service mutations that need only VIEW on their key (the caller can only write their own row;
// identity comes from the session). Exact paths, POST only. Keep this list tiny.
const VIEW_LEVEL_POSTS = new Set(["/v2/api/safety/complete"]);

// sched-desk-01: extra keys that grant READ ONLY (GET/HEAD) on an otherwise-mapped path. Never consulted for
// mutations. Used so the schedule desk's read-only OrderDetailModal works for roles without Job Board access.
// Mirrored by API_READ_ONLY_ALT_KEYS in _worker.js/lib/core.js (legacy packing-slip read) — keep in sync.
// Do NOT add schedule.desk to the /v2/api/board PERMISSION_MAP row instead: Cutting Team holds schedule.desk
// EDIT, which would then let it PUT order changes.
const READ_ONLY_ALT_KEYS: Array<{ pattern: RegExp; keys: string[] }> = [
  { pattern: /^\/v2\/api\/board\/(?!search\/?$|trailer-stops\/?$)[^/]+\/?$/, keys: ["schedule.desk"] },
  { pattern: /^\/v2\/api\/board\/[^/]+\/prints(\/[^/]+)?\/?$/, keys: ["schedule.desk"] },
];

// admin-02 — mirrors legacy ESCAPE_PREFIXES (_worker.js/index.js): a REAL administrator always passes the
// gate on the admin surface, even while testing as a role whose permissions would deny it — otherwise an
// admin testing as e.g. Loading Team could not reach /v2/admin to stop testing.
const ADMIN_ESCAPE_PREFIXES = ["/v2/admin", "/v2/api/admin"];

// dlv-02: per-load delivery times live under /v2/api/orders/:id/ but are acted on from the v2
// logistics dashboard too. PERMISSION_MAP is prefix-only, and its /v2/api/orders row would 403 a
// logistics-only role (Staff holds logistics.dashboard edit without `orders`), so these exact path
// shapes are checked first. Same any-key-grants semantics as PERMISSION_MAP.
const PATTERN_PERMISSION_MAP: Array<{ pattern: RegExp; keys: string[] }> = [
  // mlc-05: shared carrier dropdown list. Must be matched here — the PERMISSION_MAP prefix
  // "/v2/api/carrier" (Carrier View, logistics.carrier_view) would otherwise prefix-match
  // "/v2/api/carrier-options" and 403 every internal user. POST is narrowed in the handler.
  {
    pattern: /^\/v2\/api\/carrier-options\/?$/,
    keys: ["orders", "logistics.dashboard", "logistics.bol", "logistics.load-builder"],
  },
  // chg-01: change warnings — list, /:jobId and /ack. Read by the Job Board (jobs) and logistics
  // (logistics.dashboard; the handlers' canReadAlerts still requires one of those two). POST /ack is
  // narrowed in the handler per team + kind (jobs / logistics.dashboard / logistics.bol edit).
  // chg-03: logistics.bol is listed so BOL rights alone (dashboard view-only) can pass the POST gate
  // for "Reprinted & verified" (logistics/bol).
  { pattern: /^\/v2\/api\/change-alerts(\/[^/]+)?\/?$/, keys: ["jobs", "logistics.dashboard", "logistics.bol"] },
  // Ack = the shipment-edit gate on the logistics dashboard.
  { pattern: /^\/v2\/api\/orders\/[^/]+\/load-times\/ack\/?$/, keys: ["logistics.dashboard"] },
  // dlv-03: GET is read by order entry / Job Board and by the logistics dashboard, BOL modal, Load
  // Builder and dock. PUT is narrowed in the handler to `orders` OR `logistics.dashboard` edit.
  {
    pattern: /^\/v2\/api\/orders\/[^/]+\/load-times\/?$/,
    keys: ["orders", "logistics.dashboard", "logistics.bol", "logistics.load-builder", "logistics.loading"],
  },
  // mlc-01: per-load carriers — same readers as load-times (legacy Load Builder GETs it in mlc-03).
  // PUT is narrowed in the handler to `orders` OR `logistics.dashboard` edit.
  {
    pattern: /^\/v2\/api\/orders\/[^/]+\/load-carriers\/?$/,
    keys: ["orders", "logistics.dashboard", "logistics.bol", "logistics.load-builder", "logistics.loading"],
  },
  // live-03: per-load Live Load arrival times. GET = same readers as load-carriers; PUT is narrowed in
  // the handler to `logistics.dashboard` edit (or admin) — only logistics sets it.
  {
    pattern: /^\/v2\/api\/orders\/[^/]+\/live-load-times\/?$/,
    keys: ["orders", "logistics.dashboard", "logistics.bol", "logistics.load-builder", "logistics.loading"],
  },
];

function permissionKeysFor(pathname: string): string[] | null {
  const pattern = PATTERN_PERMISSION_MAP.find((m) => m.pattern.test(pathname));
  if (pattern) return pattern.keys;
  return PERMISSION_MAP.find((m) => pathname.startsWith(m.prefix))?.keys ?? null;
}

export const config = {
  // basePath: "/v2" in next.config.mjs prepends /v2 to every matcher automatically.
  // Do NOT include /v2 here — that would compile to /v2/v2/... (double-prefix).
  // Negative lookahead excludes _next/static, _next/image, and favicon from the auth gate.
  // This already covers /v2/api/schedule-board and /v2/schedule — no change needed here.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

export async function middleware(request: NextRequest) {
  let db: any;
  try {
    const { env } = await getCloudflareContext();
    db = (env as any).DB;
  } catch {
    // next dev: edge runtime can't load wrangler — pass through for local dev.
    return NextResponse.next();
  }

  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/v2/api/");

  // trk-01: driver track (the QR on every BOL) — public by design. The BOL access token in the URL is the
  // credential and every handler validates it. EXACTLY the page /v2/track(/…) and the API /v2/api/public/track/…
  // — never a general /v2/api/public prefix. No X-User-* headers are injected, and any a client sends are
  // stripped; the public handlers never read them.
  // acct-01: also the two legal pages /v2/legal/eula and /v2/legal/privacy (the EULA / Privacy URLs registered for the
  // Intuit QuickBooks app, which outside reviewers open signed out). Static content; exact paths, never a /v2/legal prefix.
  if (
    url.pathname === "/v2/track" ||
    url.pathname.startsWith("/v2/track/") ||
    url.pathname.startsWith("/v2/api/public/track/") ||
    // acct-01: public legal pages (Intuit app EULA / Privacy URLs). EXACTLY these two pages.
    url.pathname === "/v2/legal/eula" ||
    url.pathname === "/v2/legal/privacy"
  ) {
    const publicHeaders = new Headers(request.headers);
    for (const k of Array.from(publicHeaders.keys())) {
      if (k.toLowerCase().startsWith("x-user-")) publicHeaders.delete(k);
    }
    return NextResponse.next({ request: { headers: publicHeaders } });
  }

  // qb-02: Intuit webhook — unauthenticated by necessity; HMAC-verified (fail closed) in the handler.
  // EXACT path + POST only. Do not widen to a prefix.
  if (url.pathname === "/v2/api/qb/webhook" && request.method === "POST") {
    return NextResponse.next();
  }

  if (!db) {
    return isApi
      ? NextResponse.json({ ok: false, error: "Missing D1 binding" }, { status: 500 })
      : new NextResponse("Missing D1 binding", { status: 500 });
  }

  let user;
  try {
    user = await validateSession(db, request.headers.get("Cookie"));
  } catch (e) {
    if (e instanceof SessionLookupError) {
      const body = { ok: false, error: "session_unavailable", transient: true };
      return isApi
        ? NextResponse.json(body, { status: 503, headers: { "Retry-After": "2", "Cache-Control": "no-store" } })
        : new NextResponse("Session temporarily unavailable, please retry.", {
            status: 503,
            headers: { "Retry-After": "2", "Cache-Control": "no-store" },
          });
    }
    throw e;
  }

  if (!user) {
    if (isApi) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    return NextResponse.redirect(new URL("/login.html", url.origin));
  }

  const action =
    request.method === "GET" || request.method === "HEAD" ||
    (request.method === "POST" && VIEW_LEVEL_POSTS.has(url.pathname.replace(/\/$/, "")))
      ? "view"
      : "edit";
  // Unmapped path (null) stays ungated as before; a mapped path passes if the user holds ANY of its keys.
  const requiredKeys = permissionKeysFor(url.pathname);
  const permitted =
    requiredKeys === null ||
    requiredKeys.some((k) => hasPermission(user, k, action)) ||
    (action === "view" &&
      (request.method === "GET" || request.method === "HEAD") &&
      READ_ONLY_ALT_KEYS.some((m) => m.pattern.test(url.pathname) && m.keys.some((k) => hasPermission(user, k, "view")))) ||
    (user.isRealAdmin && ADMIN_ESCAPE_PREFIXES.some((p) => url.pathname.startsWith(p)));
  if (!permitted) {
    if (isApi) return NextResponse.json({ ok: false, error: "Access denied." }, { status: 403 });
    return NextResponse.redirect(new URL("/?access_denied=1", url.origin));
  }

  const headers = new Headers(request.headers);
  headers.set("X-User-Id", String(user.userId));
  headers.set("X-User-Role", user.role);
  headers.set("X-User-Name", user.displayName || user.username);
  headers.set("X-User-Is-Admin", user.isAdministrator ? "1" : "0");
  // admin-02 — real-admin flag (true even while testing as a role; X-User-Is-Admin is false then) and the
  // simulated role's name (URI-encoded; header values must be ASCII). Always set/cleared here so a
  // client-supplied value can never survive.
  headers.set("X-User-Is-Real-Admin", user.isRealAdmin ? "1" : "0");
  headers.delete("X-User-Simulating-Role");
  if (user.simulatingRole) headers.set("X-User-Simulating-Role", encodeURIComponent(user.simulatingRole.name));
  headers.set(
    "X-User-Can-Manage-Cutting",
    hasPermission(user, "manufacturing.cutting.manage", "edit") ? "1" : "0"
  );
  headers.set(
    "X-User-Can-Override-Cutting",
    hasPermission(user, "manufacturing.cutting.override", "edit") ? "1" : "0"
  );
  headers.set(
    "X-User-Can-Manage-Notes",
    hasPermission(user, "notes.manage", "edit") ? "1" : "0"
  );
  // Loading v2 unit 3b — one header for every manager-only dock action (bay assignment, yard,
  // in-transit, revert, and trailer-# edit). Legacy's UI hides these behind the same
  // `logistics.loading.manage` check but its backend never actually gated trailer-# server-side
  // -- this header (checked in the route as defense-in-depth, same pattern as
  // X-User-Can-Manage-Cutting) closes that one real gap while matching every other action.
  headers.set(
    "X-User-Can-Manage-Loading",
    hasPermission(user, "logistics.loading.manage", "edit") ? "1" : "0"
  );
  // prod-a-02 — manager-only Production Log actions (add dropdown options, soft-delete a sheet).
  headers.set(
    "X-User-Can-Manage-Production",
    hasPermission(user, "production.manage", "edit") ? "1" : "0"
  );
  // bem-01 — BOL Email Queue is edit-only (GETs included); routes + page check this header.
  headers.set("X-User-Can-Edit-Bol", hasPermission(user, "logistics.bol", "edit") ? "1" : "0");
  // marina-01: Marina Foam inspection — view shows the /v2/qc entry button; edit enables inspecting.
  headers.set("X-User-Can-Marina", hasPermission(user, "qc.marina", "view") ? "1" : "0");
  headers.set("X-User-Can-Edit-Marina", hasPermission(user, "qc.marina", "edit") ? "1" : "0");
  // saf-01: training-records view (read) + group sign-off / void (POSTs under /manage → middleware demands edit).
  headers.set("X-User-Can-Manage-Safety", hasPermission(user, "safety.manage", "view") ? "1" : "0");
  // saf-03: edit level — group sign-off + void UI (the routes are POSTs under /manage, so middleware already demands edit).
  headers.set("X-User-Can-Edit-Safety-Manage", hasPermission(user, "safety.manage", "edit") ? "1" : "0");
  // tasks-01: Daily Tasks manager — view (page + reads) and edit (create/change/delete).
  headers.set("X-User-Can-Manage-Tasks", hasPermission(user, "tasks.manage", "view") ? "1" : "0");
  headers.set("X-User-Can-Edit-Tasks", hasPermission(user, "tasks.manage", "edit") ? "1" : "0");
  // P439 — JSON blob of the user's merged role permissions, so legacy endpoints (e.g.
  // /api/jobs/:id/assignments, /api/jobs/:id/shifts) and the new v2 /v2/api/orders/:id/shifts
  // route can gate manager-only writes on the same blob the legacy worker already trusts.
  // Value is "{}" if the user has no role permissions (e.g. legacy `role` TEXT-column row with
  // no roles.id assignment); consumers must JSON.parse it defensively.
  headers.set("X-User-Permissions", JSON.stringify(user.permissions || {}));

  return NextResponse.next({ request: { headers } });
}
