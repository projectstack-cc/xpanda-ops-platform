# xPanda Ops Platform — Backlog

> **Process:** When an item ships, its entry moves to `CHANGELOG.md` (keyed to its prompt #) and is
> deleted from `BACKLOG.md`. BACKLOG is forward-looking only. Drift check: diff `Prompts/` against
> `CHANGELOG.md` — any prompt missing from the changelog is a gap.
>
> Shipped items live in `CHANGELOG.md`.

---

## v2 Migration — Legacy Retirement

> **Decision (2026-10-08):** the finish line is **full retirement**. Every legacy surface is ported to v2
> (QC, Reports, Admin, Safety and the shell/auth included), then `_worker.js` and the Pages project retire.
> **Rollout order is not decided**, so the sub-sections below are inventory, not sequence. A legacy page is
> retired only after its v2 replacement has run on the floor without fallback use.

### Job Board — legacy `jobs/index.html` (Classic Board) → `/v2/board` · CLASSIC RETIRED (jb-09)

- [x] **jb-09 — Classic Job Board retired.** `jobs/index.html` is a redirect stub to `/v2/board`; the originals
  are in `jobs/_archived/` (reference only). Every `/api/jobs*` worker route stays — v2 calls them. Shipped
  items in CHANGELOG → Job Board.

### Job Board redesign (jbr) · DONE (jbr-01 → jbr-05, shipped items in CHANGELOG → Job Board)

Series from the approved canvas ("v2 Home + Nav redesign" → Job Board page, 2026-12-04). The scope doc
(`claude/job-board-redesign-scope.md`) lives in the Claude project, not this repo. Open follow-ups:

- [ ] **jbr-03 follow-up** — move `OrderEntryForm`'s line editor onto `components/orders/LineItemsEditor.tsx` (jbr-03 left `OrderEntryForm` untouched; it still has its own copy and its own `PartsPicker` mount).
- [ ] **Board rows: show shift (1st/2nd) next to crew** — needs `shifts` in `GET /v2/api/board` (jbr-04 left it out; no API change in that prompt).
- [ ] **jbr-05 follow-up — dead `JobQuickEdit`.** No caller passes `OrderDetailModal`'s `quickEdit` prop, so
  `JobQuickEdit` never renders; remove the prop and the component (check `JobAssigneeChips` / `JobShiftChips` comments).
- [ ] **jbr-01 follow-up — Steve: real print check.** Headless tests stub `print()`. On the floor PC and an iPad,
  tap **Print cut list** in the panel: the dialog must show the cut list, and printing must still work if the
  dialog stays open past ~1 s (the hidden frame is removed 1 s after `afterprint`, or 60 s at the latest).

### Logistics cleanup (lgx-c) — DONE 2026-12-09

lgx-c-01…04 shipped (`eb57442`, `57d53a0`, `4405c2d`, lgx-c-04); details in CHANGELOG. Follow-ups:

- [ ] **lgx-c-04 follow-up — `DocumentViewerModal` scrolls slightly at laptop heights.** The prompt's viewer height
  `innerHeight − 220` plus the modal's header/padding and PdfViewer's Print/Download row comes to ~30px over `Modal`'s
  `max-h-[90vh]` at 900px tall, so the modal scrolls a little. `innerHeight − 260` would fit (still ≥ 600px at 900).
- [ ] **lgx-c-04 follow-up — `StatusChipMenu`'s open list is a plain `<ul>` (no `role=menu`).** The row-click guard
  (`lib/rowClick.ts`) skips its buttons, but a click on the list's 4px padding reaches the `<li>` and opens the panel.
  Giving the list `role="menu"` (items `menuitem`) would close it.

### Change warnings (chg)

Scope doc: `claude/change-warnings-scope.md` (Claude project). Sticky banners, not widgets (Steve, 2026-12-08).

- [x] **chg-01** — recording (`order_change_alerts`, all six hooks) + `/v2/api/change-alerts` read/ack API, no UI. Shipped; see CHANGELOG → Database / API.
- [x] **chg-02** — Job Board: sticky banner, row "Changed" marker, panel Changes section + Acknowledge (`team=production`, `lines`); Classic qty parse fix. Shipped; see CHANGELOG → Job Board.
- [x] **chg-03** — Logistics: sticky banner, row "Changed" / "Reprint BOL" marker, panel Changes with "Reprinted & verified" (`bol`) and "Acknowledge line changes" (`lines`) (`team=logistics`); the four unhooked BOL writers hooked; BOL-rights ack fix. Shipped; see CHANGELOG → Logistics (v2). **Change warnings series complete.**
- [x] ~~chg-01 open question — QB address changes.~~ Moot: QB apply refuses any order with a BOL (`floorState`), so a QB address change can never need a reprint. Closed in chg-03.
- [x] ~~chg-01 follow-up — `logistics.bol`-only ack.~~ Fixed in chg-03: `logistics.bol` added to the middleware pattern's keys; the ack handler still requires `logistics.bol` edit for `bol` and `logistics.dashboard` edit for `lines`.
- [x] ~~chg-01 open question — BOL-content writers with no alert hook.~~ Closed in chg-03 (Steve, 2026-12-09): load carriers (`load_carrier_edit`), manual load times (`load_time_edit` / `load_shipday_edit`) and the board quick-edit ship date (`board_ship_date`) now raise `bol` alerts; direct BOL edits (`PUT /v2/api/bols/:id`) don't, by design (the edit is the reprint). **Correction:** chg-01 listed "per-load ship day on `PUT /v2/api/loading-assignments`", but that PUT never writes `ship_date` (ship-days-01 removed it); a load's ship day is `job_load_times.delivery_date`, copied to `loading_assignments.ship_date` by the `trg_jlt_shipday_*` triggers, so the ship-day alert is raised by the load-times PUT. loading-assignments gets a comment only.

### Logistics dashboard — legacy `logistics/index.html` (Classic) → `/v2/logistics` · LEGACY RETIRED (lbr-11)

- [ ] **v2-wide `--danger-text` foreground sweep (found in lgx-boldel-01).** `--danger-text` is #fff (text ON red), but ~30 v2 lines use `text-[var(--danger-text)]` as a red foreground on light surfaces (EditorGuards, PartsLibraryPanel, ShipmentEditModal, LoadPickerModal, ProductionBoard, CarrierChargeModal, TrailerDiagram, NoteRow, CustomizeEditor, …), so those errors/icons render invisible. Classify each use (on-red-bg = keep; foreground = swap to `--danger-bg`), or add a dedicated `--danger-fg` token and sweep.
- [ ] **lgx-boldel-01 follow-up — dedupe BOL lock/cleanup.** PUT /v2/api/bols/:id's inline bol-lock-01 check and POST's regenerate-replace cleanup loop duplicate `lib/logistics/bolDelete.ts`; switch them to the helpers.
- [ ] **`shipments.trailer_number` is dead for job-linked shipments** (trailer # lives on
  `loading_assignments` since lgx-rows-01), but v2 still writes it for job-less shipments (`ShipmentEditModal.tsx`):
  drop only after job-less shipments move their trailer # to `loading_assignments`.

### Load Builder — legacy `logistics/load-builder.html` → `/v2/logistics/load-builder` · LIVE (lbr-11)

- [ ] **Dissolve measures flat headroom and weight against `state.dims`, not the receiver trailer's own dims**
  (found during lb-edge-02, pre-existing). On an auto-downsized plan (53ft + a 26ft Box Truck), a flat move onto the
  box truck is sized against 109″ / 44,000 lb instead of 108″ / 28,000 lb. `validateForApply` still blocks a bad
  apply, but the preview can propose it. On-edge receivers already use their own trailer's tiers.
- [ ] **Decide whether dissolve should also ignore the 3″ top-off rule** (lb-topoff-01 lifted K in Customize only).
  `dissolve.ts` still keeps K, since it proposes moves automatically the way the auto-packer does; a supervisor can
  still hand-stack thin pieces after dissolving. Steve to confirm or overrule.
- [ ] **Shift to wall on trailers with on-edge columns** — `reflowTrailer` still only closes empty rows on a trailer
  with any on-edge column (lb-box-03 behaviour, left as is by lb-edge-01). Revisit now that edge stacks can move.
- [ ] **lgx-review-01 follow-up — Load Builder "Generate BOLs" has no post-generate review step.** LoadPlanView's BolGenerateModal path still just closes. Job-less plans have no job_id, so wiring it needs BolViewerModal to accept saved BOL ids (or the POST responses) instead of a jobId.
- [ ] lb-diag-01 follow-up — decide the `EditorGuards.tsx` overflow wording ("…past the rear of the trailer there").
  lb-diag-01 renamed the floor terms to WALL / DOORS but left this message alone. Which end a row overflows from is a
  judgement call.
- [ ] lbr-rot-01 follow-up — a too-tall-as-entered part that shares its L×W footprint with another SKU joins a 2+
  member family, which only offers flat / flat-rotated (never tips height), so it stays unplaced. Harness: INV 4462,
  4×55×110 (with 4×55×96) — 10 pcs. Fix idea: split envelope-misfit members into their own family.
- [ ] lbr follow-up — multi-truck loads: topped stacks that spill across a truck boundary open the next truck's nose
  row; consider per-truck top-off placement. (lbr-03 audit: planner-backed v2 frontRowMixed = 36.)
- [ ] v2 Load Builder is English-only; legacy had en/es/ht in `logistics-i18n.js` (archived: `logistics/_archived/logistics-i18n.js`).

### Dock Loading — legacy `logistics/loading.html` → `/v2/logistics/loading` · CUT OVER (dock-04)

- [ ] **Unit 3b follow-up — i18n for the new dock dashboard labels.** `DockAssignmentCard.tsx`/`AssignBayModal.tsx`/`LoadedChecklistModal.tsx`/`DockBoard.tsx`/`TeamView.tsx`/`BayListItem.tsx`/`ShippingInfoModal.tsx`/`PullJobModal.tsx`/`PhotoGalleryModal.tsx` ship English-only strings (v2 has no i18n spine wired yet, matching every other v2 UI unit so far) — needs a pass once v2 gains one.
- [ ] Delete `logistics/loading.html` stub + its `logistics-i18n.js` loading keys once access logs show no hits (stub added dock-04).
- [ ] **Dock tablet i18n (Español / Kreyòl labels)** once the v2 i18n spine reaches logistics (dock-10 ships English-only).
- [ ] **Dock tablets — Fully Kiosk setup:** start URL `/v2/dock?bays=NN,NN` per tablet, keep-screen-on, exit PIN, return-to-start-URL on idle; consider a shared dock-tablet login with Loading Team permissions if sessions expire too often.
- [ ] *(optional)* **wake-lock / keep-awake for dock tablets (Screen Wake Lock API)** — only if tablets dim during loading (dock-08 follow-on).
- [ ] Packing instructions — consider surfacing on the loading sheet / BOL once the team is consistently filling them in (dock-12 shows them on the tablet only).
- [ ] **dock-05 follow-up — require ≥1 photo before "Confirm & mark loaded" enables.** Deferred on purpose: make it mandatory once Steve confirms the dock team is consistently using the photo step (dock-05 added the after-the-fact add flow as the forgiving interim).

### BOL Email — `logistics/bol-email.html` · RETIRED (bem-03), v2 at `/v2/logistics/bol-email`

- [ ] Delete the `logistics/bol-email.html` redirect stub and its `/^\/logistics\/bol-email/` `PATH_PERMISSION_MAP` row in `_worker.js/lib/core.js` once access logs show no hits (legacy route, API gate and i18n keys already removed in bem-03).
- [ ] BOL Email v2 i18n (es/ht) — English-only in bem-01.
- [ ] tls-01's `nextShipDay` (to-load sheets) could reuse `lib/logistics/bolEmail.ts`'s holiday-aware `nextShippingDateStr` — plant_holidays now has a v2 owner.

### Manufacturing calculators · CUT OVER (blk-03)

- [ ] Delete the `manufacturing/block-calculator.html` redirect stub once access logs show no hits (same rule as the holey-board stub).
- [ ] `manufacturing/manufacturing-i18n.js`: the Manufacturing home still uses its `blockCalc*` tile keys, so the file stays; the old block-calculator page keys can go with the Manufacturing home's own port.
- [ ] Delete the `manufacturing/holey-board-calculator.html` redirect stub once access logs show no hits (hb-archive-01; original kept in `manufacturing/_archived/`).

### QC · v2 COMPLETE at /v2/qc (qc-01..08)

- [ ] qc follow-up — view a past inspection (samples + nominals) from the drill-down; today only the latest result chip shows.
- [ ] qc follow-up — "Line changed since inspection" only flags; decide whether a changed line should drop back to Not inspected.
- [ ] qc follow-up — customers not in the FINAL INSPECTION master sheet land in the default Drive folder (drive_customer NULL). Add them to the sheet (Name, Active=YES, Folder ID) to route their PDFs.
- [ ] qc follow-up — admin bulk inspect (qc-06) skips lines with unreadable dimensions; if that list is long in practice, consider a per-line nominal override in the bulk modal.
- [ ] qc-09 follow-up — delete the dead `addCustomer` / `addIncidentCustomer` functions from the Inspection Tool script (unreachable since qc-09 removed their `doGet` dispatch lines).
- [ ] Incident follow-up — add root cause / corrective actions after the initial report (today: create-only, like legacy; the Doc is the record).
- [ ] Incident customers not in the incident customer sheet land in the default incident folder — add them to the sheet to route their Docs.
- [ ] Delete the qc/ redirect stubs once logs show no hits.

### Reports · CUT OVER — v2 at /v2/reports (rpt-01…05)

- [ ] Delete the reports/* redirect stubs (and reports/_archived/) once Cloudflare logs show no hits — same rule as the qc/* stubs.
- [ ] Reports i18n (en/es/ht) — legacy `reports/reports-i18n.js` as the source
- [ ] Cutting data hygiene (from rpt-01 numbers): operators tap Start/Stop without cutting (8/32 sessions < 1 min, wk of 10-16) and tick items off with near-zero session time; floor training, not code
- [ ] Incident rate depends on jobs being marked shipped/archived promptly — on 10-23 only 40 of 108 October jobs were (the current month reads high until they are).
- [ ] Customer alias table (lib/reports/incidents.ts) — add variants as new spellings appear; or a customers table if the platform gets one.

### Admin · RETIRED — v2 at /v2/admin (admin-08 cutover, admin-11 close-out)

- [ ] i18n (en/es/ht) for /v2/admin — English-only at port time (bem-01 precedent); legacy `admin/_archived/admin-i18n.js` has the catalog to reuse.

### Safety · MIGRATED (saf-04) — SDS standalone at xpanda-sds, training on v2 (`/v2/safety`)

- [ ] **Orchestrator data step (after saf-04 deploys):** DROP TABLE completions (3 rows, Steve's Feb 2026 tests) via the D1 connector with Steve's OK; record under saf-04.
- [ ] Steve: delete the `ADMIN_KEY` secret from the legacy Pages project (nothing reads it after saf-04).
- [ ] Delete the `safety/*` stubs and `safety/_archived/` once access logs show no hits (same rule as the other stubs).
- [ ] **Native-speaker review — saf-02/03 strings:** the NEW es/ht `safety.*` and `safety.records.*` keys and `lib/safety/blockText.ts` (topics, video titles/descriptions, HT block titles) are machine-translated; lists in CHANGELOG saf-02 and saf-03. HT dates use French month names (no ICU `ht` locale).
- Out of scope (Steve, 2026-11-16): annual refresh / required-by-role training rules.
- [ ] Delete the `safety/sds.html` stub and the `/safety/pdfs/*` worker redirect once access logs show no hits.
- [ ] `safety/index.html` header overflows a 390px phone by 9px (logo + language row don't wrap; the header's
  `flex:1` column needs `min-width:0`). Pre-existing, unchanged by sds-02; found in its Playwright check.
- [ ] Safety v2 scope is now **training only** (blocks 01–09 + admin, completion ↔ users, i18n). SDS is out of
  scope: it stays standalone and public (HazCom: no login barrier).
- [ ] Optional: add sds.xpandaops.com as a custom domain on xpanda-sds. Keep xpanda-sds.pages.dev working forever
  (QR codes).
- [ ] Finish caption translation (i18n)
- [ ] **Native-speaker review pass on the Safety i18n catalog** (es/ht) — the SDS/training strings are machine-translated; given liability exposure on a safety portal this should get verified by a native speaker before being treated as authoritative. Non-blocking.
- [ ] **Dark mode Bucket A — remaining passes** — P184 audit identified Bucket A hits in Safety (0% token adoption — highest priority), `logistics/load-builder.html` (local token system, separate batch), and `track/index.html` (standalone, no tokens.css). P186 covered all other modules. These three remain for dedicated prompts.

### Shell phase (home → account/legal/track → bell/push/PWA → API port → auth → stubs & hosting) · IN PROGRESS

Scope: Claude project `claude/home-nav-scope.md` + `claude/shell-phase-inventory.md`. home-01 is the first shell-phase prompt.

- [x] **home-01 — the platform home at `/v2`** (floor home + manager shell, `home.manager` key, `GET /v2/api/home/me`,
  `/` and `/manufacturing/` → `/v2` stubs, nav click-pin). Shipped items in CHANGELOG → Admin / Platform.
- [x] **home-02 — manager home live panels** (KPI row, shipments, needs attention, cutting) via
  `GET /v2/api/home/manager`, rendered into `#home-manager-panels`; safety left "My day"; language moved to a header
  menu. Shipped items in CHANGELOG → Admin / Platform. Steve assigns `home.manager` in /v2/admin → Roles; until a role
  holds it, managers get the floor home.
- [ ] **home-02 follow-up — QB review rows link the order, not the review.** qb-03 (review UI on `/v2/board`) isn't
  built, so the manager home's QB rows open `/v2/board?job=` (the order panel). Repoint when qb-03 ships.
- [ ] **home-02 follow-up — check `GET /v2/api/home/manager` timing on prod.** Local: handler 30–47 ms, ~270–300 ms
  end to end on the small local DB. Read the `Server-Timing: manager;dur=` header on prod (Administrators get the manager home right away). If slow, look first
  at the two `ROW_NUMBER()` "last session" queries (they scan all closed cutting/chunk sessions).
- [ ] **home-02 follow-up — Hole Cutter card has no progress.** `hc_slots` has no job, target or queue, so the card shows
  only running/idle. Needs a data-model decision (per-session counts) before it can show a bar.
- [ ] **hc-01 follow-up — a 2nd-shift count saved after midnight lands on the next date.** `count_date` is the ET date of the
  save (per the prompt), so a count for last night's 2nd shift saved at 12:10 AM doesn't clear yesterday's missing flag. If it
  happens, let the modal pick the date (yesterday / today) or map 00:00–02:00 to the previous date.
- [ ] **hc-01 follow-up — Hole Cutter consumption from floor counts.** The end-of-shift counts are the first step; derive
  holed / consumed per shift (count deltas + runs) once Steve scopes it. `hc_slots.total_holed` is no longer written (column kept).
- [ ] **trk-03 follow-up — a delivery-issues report in /v2/reports**, if Steve wants the history (every refused /
  partial / damaged delivery, acknowledged or not, from `delivery_reports`).
- [ ] **trk-02 follow-up — native-speaker review of `track.*` ES/HT** (`lib/i18n.ts`, the driver track page).
- [ ] **trk-02 follow-up — the driver page needs signal to first load.** Once loaded, a delivery is queued offline
  (IndexedDB) and the PDF assets are cached in memory, but opening `/v2/track/<token>` with no signal fails. A
  service-worker cache for `/v2/track` is a possible later step.
- [ ] **trk-01 follow-up — driver page zones for BOLs without a zone snapshot.** The track lookup reads a load's zones
  from its BOL's `render_overrides.zoneColumns.zoneData` (written when a zoned truck's BOL is generated in v2). A zoned
  order whose BOL has no snapshot (legacy-generated, or generated before lbz-bol-02) shows no zones on the driver page.
  Fixing it needs the Load Builder pack server-side; decide whether it's worth it.
- [ ] **Bell / push / PWA** — `manifest.json`'s `start_url` is now `/v2/` (acct-01; `id`/`scope` stay `/`).
  `shared/notif-bell.js` (v2 loads it via `NotificationBell`) still moves to v2; the rest is folded into the API port
  item below.
- [ ] **API port** — the remaining legacy `/api/*` routes v2 still calls (`/api/jobs*`, `/api/auth*`,
  `/api/loading-assignments*`, `/api/combos`, `/api/public`). Also move `/api/notifications*` + `/api/push/*`,
  `sw.js` and `manifest.json` into v2 before retiring Pages.
  - Ported (api-01): `/api/parts`, `/api/load-builder-skus` (GET), `/api/address/validate`, `/api/assignable-users`
    → `/v2/api/*`. The legacy routes are still live; drop them with the stubs after a log check.
  - `/api/bol-customers` and `load-builder-skus` POST/PUT/DELETE/`seed`/`all` have no v2 caller (only comments in
    `BolGenerateModal.tsx`): confirm via logs and drop with the stubs instead of porting. (api-01)
  - Permission mismatches carried over 1:1 (api-01, not changed): the address check is gated on `jobs`, but order
    entry (`/v2/orders`, desk batch upload) is on `orders`, so an `orders`-only user gets a 403 and the check
    silently fails open. Likewise `/v2/api/parts` needs `manufacturing.calculators`, so the order-entry
    `PartsPicker` / part matching (via `partsCache.ts`) gets no parts for a user without it. Decide whether to widen
    those rows.
  - `/legal/*` and `/account/password` legacy redirects go away with the hosting cutover (the v2 Worker must then
    answer `/legal/eula` and `/legal/privacy` itself, since they're the Intuit-registered URLs). (acct-01)
  - Retire legacy `/api/public/bol-*` once Carrier View's upload moves to `/v2/api/public/track` (carrier upload
    source). (trk-04)
- [ ] **Auth** — port login + cookie issuance into v2. This retires the auth bridge's "read, not handshake" constraint (§9a #3).
- [ ] **home-01 follow-up — "My day" with only the notes callout leaves a blank left half** (the usual manager case:
  unread notes, no tasks). Let the callout fill the card when there are no tasks (home-02's panels don't change this; safety no longer appears).
- [ ] **home-01 follow-up — INV links in "My day" need `jobs` view.** Without it they render as plain text (the board
  would bounce to access-denied). Flip in `HomePage.tsx` (`canJobs`) if Steve wants links for everyone.
- [ ] **home-01 follow-up — exact `www.xpandaops.com/v2` worker route.** The v2 route is `/v2/*`, so a bare `/v2`
  is served by Pages (fallback → root stub → `/v2/`, one extra hop). Adding an exact `/v2` route in
  `cutting-pilot/wrangler.toml` removes the hop; it's a prod routing change, so ship and check it on its own.
- [ ] **Stubs & hosting** — retire the legacy redirect stubs (`/`, `/manufacturing/`, `/jobs/`, `/logistics/`, `/qc/`,
  `/reports/`, `/production/`…), then `_worker.js` and the Pages project.
  - **`/track/*` must become a v2 route** when Pages retires (trk-04): every printed/emailed BOL QR is
    `/track/<token>` (both `bolShared.ts` and `bol-shared.js` still print it, on purpose), served today by the
    `track/index.html` redirect stub. Add a `/track/*` worker route (or a Next redirect) before turning Pages off.

---

## Auth / Session

- [ ] Register /sw.js independently of shared/notif-bell.js (currently only registered on legacy pages via the push bell). Not required for Chrome install today, but install/offline shouldn't ride on the notification UI. (Follow-on from pwa-01.)
- [ ] **P408 follow-up — audit other unbatched hot-path writes against the shared D1.**
  `schedule-ingest.ts`'s cron writes were the one identified structural contention hazard against
  the same D1 `validateSession` reads on every request (P404 investigation, batched in P408). If
  `wrangler tail` (both workers, filtered on `Session validation failed:`/`transient_session_lookup_failure`)
  still shows transient hits persisting after P405–P408 all ship, look for other sequential
  per-row write loops against the shared D1 (legacy `_worker.js` bulk-insert/import paths,
  the QBO sync path) as the next contention source to batch.
- [ ] **P406 follow-up — ten v2 `page.tsx` server components re-call `validateSession()`
  independently of `middleware.ts`.** `schedule`, `schedule/desk` (added by P425, after this item
  was first written), `orders`, `board`, `blocks`, `loading`, `notes`, `production`, `cutting`,
  `cutting/crosscutter` each call `validateSession()` a second time (to
  read `isAdmin`/`permissions` for client props) after the middleware already validated the same
  request. Low risk (middleware's matcher covers every page route and already 503s on the common
  transient case before the page runs; Next.js's Server Component error boundary handles an
  uncaught throw more gracefully than a raw crash), but if `wrangler tail` ever shows
  `SessionLookupError` surfacing from a page component specifically, wrap these the same way
  `auth.js`'s `resolveSessionUser()` does.

## Production Log (v2)

- [ ] The sheet picker's block count stays at its page-load value while blocks are added (it only refreshes when a
  sheet is started, closed or reopened). Seen in mold-01, older than it.
- [ ] COA email intake: read supplier COAs from a mailbox instead of a manual upload (coa-01).
- [ ] COA auto-filing to Google Drive (coa-01).
- [ ] COA "undo this upload" action: remove a saved delivery's ledger rows, COA rows and PDF. Today the
  fix is Adjust bags on each lot (coa-01).
- [ ] Restore UI for soft-deleted production sheets (currently DB-only — `deleted_at` set via
  prod-a-02's manage/sheets delete, no admin view to browse/undelete them).
- [ ] Options admin: rename/reorder dropdown values (retire/restore exists via prod-a-02's
  manage/options PATCH; renaming and manual sort-order changes do not).
- [ ] Expansion sheet supplier/bead type can still be edited after batches (only density is
  locked). The silo's supplier/type come from the lot, so progress is unaffected, but the header
  can disagree with its batches. (found in prod-d-02)
- [ ] Revisit block-weight spec bands after Steve reviews prod-c-04 control limits across
  a real run; consider a per-recipe target + tolerance as recipe v2. (Steve declined spec bands for v1.)
- [ ] Report: consider moving stats server-side if filtered ranges regularly hit the
  5,000-row cap.

---

## Carrier View (v2)

- [ ] **mlc-04 follow-up — the Carrier View Schedule tab is sheet-driven (`schedule_rows.carrier`, order-level).** A split order still shows there until the sheet itself is per-load. (The per-load multi-carrier feature, mlc-01..04, is otherwise complete.)

- [ ] **carrier-11 follow-up — holiday calendar for nextBusinessDay (plant holidays currently treated as business days).**

- [ ] **carrier-10 follow-up — Steve eyeball History compact + expanded (light & dark, phone + wide monitor).**

- [ ] **carrier-09 follow-up — Steve: submit one real fee on a Seal load and confirm a carrier_charges row + logistics notification.**

- [ ] **carrier-09 follow-up — Steve eyeball Loading / Ready transitions on a live multi-load order (Loading 1 of 2 → Ready).**

- [ ] **carrier-09 follow-up — same white-on-white error text elsewhere.** `text-[var(--danger-text)]` (white) is used
  for plain error lines on white surfaces in `CarrierBolModal.tsx`, `cutting/BlockPlanner.tsx`,
  `components/loading/{LoadedChecklistModal,PhotoGalleryModal,PullJobModal,ShippingInfoModal}.tsx` and
  `components/logistics/{BolGenerateModal,BolViewerModal}.tsx` (also the load-builder `CustomizeEditor` delete
  buttons). Those errors are invisible in light mode. Swap to `var(--danger-bg)`, as carrier-09 did in the charge modal.

- [ ] **carrier-07 follow-up — Steve eyeball `/v2/carrier` on a wide monitor + phone (light & dark)
  before carrier launch.**

- [ ] **carrier-06 follow-up — linked groups on load-level views assume single-load linked jobs
  (true today).** If a linked job with `load_count > 1` appears, refine the key: group only its
  rows whose trailer matches a groupmate's. (also applies to `/v2/logistics` split-day entries — link-01)

- [ ] **carrier-06 follow-up — Steve eyeball `/v2/schedule` + `/v2/schedule/desk` linked rails**
  after the `linkedGroups.ts` extraction. They should render identically; the selfcheck passes,
  but no browser check was run.

- [ ] **link-01 follow-up — Steve eyeball linked borders on `/v2/board` + `/v2/logistics`.** Check the group
  border, the "Linked · same trailer" header row, and both light and dark themes. No browser check was run.

- [ ] **carrier-04 follow-up — carrier charges: logistics approve/dispute workflow.** Currently
  informational only (append-only rows, read-only on the v2 board).

- [ ] **carrier-03 follow-up — normalize `jobs.delivery_time` to a structured field at entry**
  (v2 orders form) so appointment parsing stops being best-effort.

- [ ] **carrier-02 follow-up — Logistics v2 board: surface carrier-uploaded physical BOL copies**
  (`bol_documents.doc_type='carrier_upload'`) in the shipment detail.

## Shift Notes (v2)

*(No open items — see Icebox.)*

---

## Manufacturing / Cutting (React pilot)


- [ ] **br-02 follow-up — Steve floor test: Main/Blue Line operators send a real request; Cross Cutter popup legible from the saw; 15 s feels fast enough.**
- [ ] **cc-tally-01 follow-up — Steve floor test: Tally on the CC saw tablet (glove taps, refresh survives, mismatch note).**
- [ ] **Cutting boards EN/ES/HT** — /v2/cutting and /v2/cutting/crosscutter (incl. Block Request modal + popup, and cc-tally-01's Tally / −1 / "X left" / "Target reached" / "You tallied N this run" / mismatch-note strings) are English-only. (inv-02's Deduct inventory modal, the Stop note and the Complete-with-none prompt, and hc-01's Hole Cutter floor-count panel / modal / Stop note, are already EN/ES/HT.)**
- [ ] **inv-02 follow-up — physical count of blocks molded before go-live** (Steve, separate prompt). Those blocks don't match the molding log, so every deduction of one asks to verify ("No block … in the molding log") until the count is loaded.
- [ ] **inv-02 follow-up — Steve floor test: Deduct inventory on the CC saw tablet and a Main / Blue Line tablet (type buttons, prefix refill, verify prompt, Undo within 15 min).**
- [ ] **cc-blocks-01 follow-up — legacy tile wording.** The legacy `manufacturing/index.html` Cross/Hole Cutter tile still says "Chunk task assignments" (en/es/ht i18n keys) — reword if wanted.
- [ ] **cutting-ids-01 follow-up — after deploy, re-run the orphan count; new orphans should be 0**
  (`SELECT COUNT(*) FROM cutting_line_progress clp WHERE NOT EXISTS (SELECT 1 FROM job_line_items li WHERE li.id = clp.line_item_id)` — baseline 311 on 2026-10-06).
- [ ] **Checklist adoption:** 15 of 27 Main Line completions (9/29–10/6) had zero parts checked — the activity
  report can only show what operators check.
- [ ] **cutting-decouple-01 follow-up — orphaned open sessions after ship.** With the backstop gone, watch for sessions left open on shipped jobs. If it happens in practice, add a manager-facing "close stale sessions" action on the v2 cutting board rather than restoring the backstop.
- [ ] **shift-alert follow-up — pace-based "may not finish".** Once the block-calc BOM populates
  `cutting_lines.qty_target`, gate or annotate the T-2h alert on projected completion (rate from
  `cutting_sessions.qty_done_delta`) instead of "not finished yet".
- [ ] **jb-13 follow-up — Core Covers pcs/bag: persist per order line** (`job_line_items.pcs_per_bag`,
  migration-gated) if reprint mismatches become a problem (today the value lives in the print dialog only,
  so a partial reprint matches only when the same pcs/bag values are re-entered).
- [ ] **jb-12 follow-up — flat (non-tapered) Core Covers lines.** `coreCoverLabels.ts` currently
  flags a line with no `lo-hi` taper token as unreadable (blocks printing for the order); extend
  `sizeString` and the adapter if Core Covers ever orders flat stock.
- [ ] **P413 follow-up — multi-density / customer-configurable label header.** `Core Covers` is
  currently a constant string in `bagLabels.ts` (`DEFAULT_CUSTOMER`); generalize to a per-customer
  configurable header once a second labelled customer appears.
- [ ] **P386 follow-up — inline grouped chunk breakdown in `/v2/cutting`'s `PartsPanel`/
  `OrderDetailModal`.** Currently the grouped recipe breakdown only exists in the cut-list PDF
  (both surfaces, per P386). Surfacing it inline on the board would need `hb_chunk_breakdown` on
  the `/v2/cutting` queue payload (`queue/route.ts`), which doesn't select it today.
- [ ] **P370 follow-up — bottom cut-list dock: optional per-line tabs for multi-line jobs.**
  Currently shows the operator's clocked-in line, else the job's first required line
  (`dockLine` in `CuttingBoard.tsx`) — no way to view/check a different line's parts without
  clocking into it.
- [ ] **P356 follow-up — v2 cutting queue: label/filter by shift.** P356 added `job_shifts`
  (job → 1st/2nd/3rd assignment) and `users.shift` on the legacy job board only — it does not yet
  make `/v2/cutting`'s queue route or UI aware of shift (no filter, no label). Deliberate split
  per Steve's decision flag 2; needs its own prompt (queue route + `WorkQueue.tsx`/`JobRow.tsx`).
- [ ] **P327 follow-up — homepage card for Taper Block Calculator.** P327 only linked `/v2/blocks`
  into the Manufacturing dashboard tile grid (`manufacturing/index.html`); the platform homepage
  (`index.html`) still has no direct entry point (per-prompt scope: Manufacturing section only).
  Mirror the existing pattern used for the Cutting card (P235/P298) — a dedicated `data-permission`
  gated card/button — once Steve wants a home-page shortcut.
- [ ] **P411 follow-up — offcut regions are classified (carried-forward/scrap BF) but not
  re-nested for additional finished parts.** `blockNester.ts` now correctly counts leftover face
  height, block-width strips, length ends, and lone-wedge complements into `carriedForwardBF`/
  `scrapBF` (reconciliation identity holds exactly against every mold's physical volume), and the
  offcut-recursion tier does get fewer-or-equal molds than plain greedy via a best-fit-decreasing
  mold repack — but no additional SKU pieces are ever cut FROM those offcut regions; the pool is
  an accounting/inventory concept only. Actually placing more parts into offcuts needs full 2D/3D
  guillotine bin-packing across the block's width×length plane — same scope boundary P324 already
  drew, still unbuilt, now with the honest BF accounting on top of it instead of a bare count.
- [ ] **P411 follow-up — carried-forward inventory has no routing to future jobs.** `blockNester.ts`
  reports `carriedForwardBF` per density/total but nothing persists it or offers it against a
  later order's SKU needs (ephemeral module, no DB by design). Would need a
  `block_inventory`-style table plus a matching step in this same nester once Steve wants it.
- [ ] **P309 follow-up — "clock out all" convenience (partially addressed by cutting-signout-01).**
  With multiple concurrent open sessions now possible, an operator wrapping up for the day has to
  stop each stacked `ClockedInBar` one at a time *while still on the board*. `cutting-signout-01`
  added a bulk-stop-all for the **sign-out** trigger specifically (`SignOutSessionModal.tsx` closes
  every open session in one action when the operator chooses to stop before signing out) — this
  item stays open for the separate case of stopping all sessions without signing out, e.g. a
  dedicated "Stop All" action directly on the board/`ClockedInBar` stack.
- [ ] **OpenNext 1.x upgrade (unlocks skew protection).** Steve wants skew protection (2026-10-05),
  but `cutting-pilot` is on `@opennextjs/cloudflare` ^0.3.0 (Next 14.2.5, wrangler 3) and skew
  protection (experimental) only exists in the 1.x line. Scope as its own project: (1) upgrade
  OpenNext 0.3 → 1.x and re-validate the `@opennextjs/aws` patch-package fix and
  `scripts/fix-asset-prefix.mjs`; (2) skew protection needs `run_worker_first = true` (every asset
  request then counts as a Worker invocation — weigh against invocation quota), Workers preview URLs
  enabled, env `CF_WORKER_NAME`/`CF_PREVIEW_DOMAIN`/`CF_WORKERS_SCRIPTS_API_TOKEN`/`CF_ACCOUNT_ID`,
  and a unique `deploymentId` per deploy (`getDeploymentId()`); (3) CI currently runs plain
  `wrangler deploy` — confirm it's compatible. See https://opennext.js.org/cloudflare/howtos/skew
- [ ] Surface completed_qty in the checklist/reports (progress bars per part, first-pass yield) once qty data accrues
- [ ] Cross Cutter / Hole Cutter chunk checklists (replace the shared parts list) once block-calc BOM feeds chunk counts
- [ ] **Cleanup: remove remaining dormant chunk logic** (`cut-plan/save`'s Cross Cutter chunk
  write, the P227 taper Cross Cutter derivation section in `queue/route.ts`) once the standalone
  board (P292–P294) is proven. QC Cleanup-7 already removed the `chunk-target`/`taper-yield`
  routes and the `CHUNK_LINES`-gated branches in `queue/route.ts` + the matching dead UI branches
  in `PartsPanel.tsx`/`CuttingBoard.tsx` (AUDIT-302).

---

## Floor Chat (v2)

- [ ] **Chat floor test** — Steve: post in each channel from a phone + a shared tablet, trip the filter, report a message, review it in Admin → Chat.
- [ ] **Chat HT wordlist — native-speaker review** of the Haitian Creole seed terms.
- [ ] **Chat ES/HT UI strings — native-speaker review.**

---

## QuickBooks Intake (v2)

> qb-01 and qb-02 shipped (shared `createJob`, QBO client/mapper, admin sandbox import; CloudEvents webhook + review-queue backend). Remaining milestones:

- [ ] **qb-03 — review queue UI on `/v2/board`** (retargeted 2026-10-08 from legacy `jobs/index.html`, which jb-09 eventually deletes). Build against `/v2/api/qb/pending*`:
  - a diff view (header fields + added, removed and changed lines)
  - apply, including the `confirm_overwrite` flow for 409 `platform_edits`, plus clear messaging for
    409 `floor_records` (list the reasons) and 409 `stale` (re-open to refresh)
  - dismiss, and resolve-manual (note required)
  - Notifications are already sent by the qb-02 backend (`qb.review` / `qb.error`).
- [ ] **qb-04 — OAuth connect + callback.** Callback must HTML-escape all reflected values (the old
  one had reflected XSS). State cookie. Production cutover config: redirect URI
  `https://www.xpandaops.com/v2/api/qb/callback`, launch/disconnect URLs, Invoice entity subscription.
  - **Webhook cutover checklist** (Steve + Orchestrator, in Chrome), on the Intuit Webhooks page:
    - [ ] Set the endpoint to `https://www.xpandaops.com/v2/api/qb/webhook`.
    - [ ] Enable the CloudEvents toggle.
    - [ ] Subscribe Invoice Create, Update, Void and Delete.
- [ ] **qb-05 — CDC reconciliation sweep.** The webhook returns 200 before processing, so Intuit never
  retries a processing failure. Add a periodic sweep using QBO `ChangeDataCapture` for Invoice since the
  last sweep, feeding the same `processEvents` path. Needs a cron trigger on the v2 Worker. This is
  the safety net against silent drift.
- [ ] **ord-line-01 follow-up — QB-created jobs land with no line;** the review queue / board must prompt for one before QB-R goes live. (`createJob()` is deliberately exempt from the Main Line / Blue Line rule.)

---

## Orders (v2)

> **Status:** Orders/Production-board rework built (Phase 1 P337–P340 order entry, Phase 2 P341–P344
> production board). jb-08 re-linked `/v2/board` and it is **live on the home card**; jb-09 retired the
> Classic board (`jobs/` is a redirect stub). Reuses `jobs` +
> `job_line_items`; no new schema.

- [ ] **Orders desk: `?new=1` opens the new-order slide-over** (home-01). The manager home's "+ New order" quick action
  links `/v2/orders` today because the desk has no such param; point it at `/v2/orders?new=1` once it exists.
- [ ] **Delete the `/v2/orders/desk` redirect** (`cutting-pilot/src/app/orders/desk/page.tsx`) after ~30 days of no hits. The desk has been `/v2/orders` since ord-dash-04 (2026-12-04).
- [ ] **OrderEntryForm standalone mode** (PlatformHeader / min-h-screen / no Done) is unused since ord-dash-04; remove it in a cleanup prompt once the desk has been live a couple of weeks.
- [ ] **To enter queue reads only this + next week's tabs** (sync scope, unchanged by Steve's choice 2026-12-01). Revisit if orders start landing on later tabs.
- [ ] **Desk calendar on phones is cramped** — the board's `CalendarView` 7-column grid truncates chips to "#D…" at 390 px (same on `/v2/board`). Consider a day-list fallback below `md` for both.
- [ ] **Prod stale "Time changed" backlog.** 24 jobs / 40 load rows had unacked `job_load_times` changes on 2026-12-01; only the 7 in-scope ones show on the desk. The rest (past-dated, shipped, loading, archived) stay unacked — the logistics badge still clears them one by one; bulk-ack them only if Steve asks.
- [ ] **Batch: per-load times/carriers are left to the schedule sync and the board.** ord-dash-03 batch rows never PUT `job_load_times` / per-load carriers (load count is always 1 and no delivery-time pattern is entered); the schedule sync sets times for invoiced orders, and anything else is set from the Job Board. Add per-row load count / delivery time only if Steve asks.
- [ ] **Orders desk i18n (en/es/ht).** `/v2/orders` is English-only (like Reports); move its strings and `deskLabels.ts` labels to the lang dictionaries.
- [ ] **Orders desk — density conflicts aren't persisted.** If the desk should flag them, store a per-line flag at create (schema change).
- [ ] **jb-11 follow-up — add the Priority control to `/v2/orders` (order entry)** so priority can be set at
  creation (today it defaults to Normal). Reuse `components/board/PrioritySelect.tsx` + `lib/priority.ts`.
- [ ] **jb-06 follow-up — move `PartsPicker` onto the shared `SearchPickerModal`** (one picker primitive).
- [ ] **board-prints-02 follow-up — Prints indicator (📎 N) on board rows.** Show a print count on
  `/v2/board` rows so jobs with drawings are visible without opening the modal.
- [ ] **board-prints-01 follow-up — Sweep orphaned `job-prints/` R2 objects for deleted jobs.** Legacy
  `DELETE /api/jobs` drops the `job_prints` rows but leaves their `BOL_PHOTOS` objects under
  `job-prints/<jobId>/`. Add a sweep (or delete the prefix inline once the job delete moves to v2).
- [ ] **ord-dims-01 follow-up — decide whether QB-imported orders (review/apply) are held to the blank-dims rule.**
  Today `createJob` callers other than order entry skip it.
- [ ] **ord-dims-01 follow-up — consider a stricter dims rule** ("must read as L × W × H, taper ranges allowed")
  in place of today's blank-only check.
- [ ] **board-search-01 follow-up — Calendar view + archived search results (if wanted).** Search on
  `/v2/board` merges archived/shipped matches into the List view only; the Calendar still renders the active
  feed. Extend `CalendarView` to show them (view-only) if Steve wants it.
- [ ] **jb-06 follow-up — v2 `PUT /v2/api/orders/:id` doesn't enforce `linked_ship_date_locked`.** Legacy
  `PUT /api/jobs` 409s a ship-date change on a trailer-linked job; the v2 route has no `trailer_group_id`
  check, so only jb-06's client-side guard in `OrderEditModal.handleSave` keeps a group's ship dates from
  splitting. Port the server rule (same message/code) and keep the client guard as UX.
- [ ] jb-06 note — trailer-group candidates come from the `/v2/api/board` payload, which excludes `shipped`
  jobs; legacy's `allJobs` also offered same-day shipped (non-archived) jobs. Confirm with Steve whether
  linking to an already-shipped order matters; if so, widen the candidate source.
- [ ] Density no-keyword default is blanket RC (Holey Board/Insulperm, Laminate). Physically Holey Board/Insulperm is usually virgin — revisit if a product proves virgin (one-line flip in deriveDensity).
- [ ] Board: manager-flag header for assign gating (avoid the 403 round-trip) — `JobAssigneeChips.tsx`
  (the order panel's crew chips) gates on the session's `jobs.manage` but still falls back to reading a
  403 from the legacy assign/unassign call, same as the P333 job-board UI. A dedicated header (mirroring
  `X-User-Can-Manage-Cutting`) would let the UI hide the add-picker/remove buttons up front.
- [ ] Packing-slip zones: a zone marker found only in a product row's continuation lines makes a no-thickness
  row that zone group's BDFT-total row (dropped). That holds for Holey Board (INV 4404), but a zoned
  non-HB row (e.g. Block Foam, which has no thickness token) would be dropped as a BDFT total. No real slip
  shows this yet. Add a fixture and narrow the rule if one turns up. (slip-parse-08)
- [ ] Packing-slip zones: only three zone wordings are known (`OFFLOAD <ord>` + `Label & segregate as:`,
  `<ord> TO DELIVER >` + `LABEL as`, and `DELIVER <ord> - LABEL <ZONE>` from INV 4575). Batch upload should
  surface an order whose slip text matches an **ordinal** wording (OFFLOAD / DELIVER / `<ORD> TO DELIVER`)
  but yields no zones, so a fourth wording isn't silently missed. LABEL alone is never a zone signal
  (slip-parse-10: zones require an ordinal). (slip-parse-08, reworded slip-parse-10)
- [ ] Packing-slip zones: on a slip that IS zoned (has an ordinal somewhere), any `LABEL as …` /
  `Label & segregate as:` line still opens or switches a zone, so an unrelated product label note (e.g. a
  row's continuation text `LABEL as SPARES`) would be read as a zone label: the rows after it get re-zoned
  and a `missing_ordinal` warning appears. No real slip shows this yet. Add a fixture if one turns up.
  (slip-parse-10)
- [ ] Packing-slip parse: QuickBooks lines are hand-typed. Add a fixture for each new miss Steve finds (the harness is the regression net). (slip-parse-07)
- [ ] Packing-slip parser rewrite (anchor-relative extraction + per-vendor template registry) —
  P340 ported the existing y-coordinate/x-gap heuristic parser as-is into v2; the more robust
  rewrite is still a separate, future effort (applies to both legacy and v2 copies).
- [ ] **v2 per-surface i18n extraction** (P442 shipped the `src/lib/i18n.ts` + `LangProvider`/
  `useLang` spine and a bounded 6-string proof-slice on `OrderEntryForm.tsx` only; prod-a-03 fully
  wired the Production Log board) — the rest of `OrderEntryForm.tsx` (dropzone, ship-to, process
  toggles, line items), plus `/v2/board`, `/v2/schedule`, `/v2/loading`, `/v2/carrier`,
  `cutting-pilot`'s blocks/notes surfaces each still need their own `catalog` entries registered
  and their strings wired through `t()`.
- [ ] **Expose `LangSelect` in `PlatformHeader` for all v2 pages** — prod-a-03 shipped
  `components/LangSelect.tsx` and rendered it only in the Production board's own top bar (not
  `PlatformHeader`, per that prompt's scope). Folds in the older "decide whether v2 needs its own
  language selector" question (P442 deliberately shipped none): a `PlatformHeader`-level selector
  would cover every v2 page, including ones reached by a direct deep link that skips the legacy
  home page's language selector.
- [ ] Extract the shared dashboard title block and the empty / error / loading state cards into
  `components/dashboard/` — board-ui-01 copied the logistics markup into `ProductionBoard.tsx` rather
  than extracting them (only the toolbar, day header and StatTile were shared).
- [ ] **sched-shifts-02 follow-up — `/v2/board` Job Board redesign: if shift chips are added to the list/cards, hide them via `isCuttingComplete()` (lib/schedule-status.ts) for parity with schedule + legacy board.**
- [ ] Decide whether v2 should ever set `processes[].completed` (currently only legacy pills do; unused
  in live data). board-lines-01 preserves the flag server-side but never sets it.

---

## Daily Tasks (v2)

- [ ] Later: soft warning when one person's time slots overlap; done/check-off (deliberately out of v1).
- [ ] When OpenNext Cloudflare is upgraded past 0.3.x, drop the `core/routing/util.js` hunk from `cutting-pilot/patches/@opennextjs+aws+3.4.0.patch` (fixed upstream; tasks-05).

---

## Schedule Board (v2)

*(All shipped items moved to `CHANGELOG.md` — 2026-09-04 backlog cleanup.)*

- [ ] After Jan 2: optionally delete the sched-xmas-01 theme. It is already inert outside Dec 18 – Jan 2, so this is cleanup only.
- [ ] **sched-roll-01 follow-up — Steve eyeball of the TV on a Tue and a Fri (week marker legibility, band labels).**
- [ ] **sched-roll-01 follow-up — remove the TV's calendar-week fallback** (`ScheduleBoard.tsx` branch for a response without `window`) and `WeekBand`'s TV-only `dayCount` / `aside` props once a week has passed in prod.
- [ ] **sched-dual-01 follow-up — Steve/production supervisor eyeball: dual pills on TV + desk (narrow column, multi-load "Loading X of Y" + Cutting).**
- [ ] **Pre-existing ladder gap (not changed by sched-dual-01):** a job with some lines complete and the rest not_started (none in_progress, no session) reads "Not Started". Decide whether that should be "In Production – x%".
- [ ] **sched-mobile-01 follow-up — StatusBadge + detail modal on phones.** `StatusBadge` was left at TV sizing on mobile (out of scope); bump it if it reads small on a real phone. Eyeball `OrderDetailModal` at 390px.
- [ ] **sched-mobile-01 follow-up — Steve phone eyeball of /v2/schedule/desk.**
- [ ] **sched-desk-01 follow-up — Desk order modal: prints/packing-slip reads share the `schedule.desk` read-only alt — if more modal sections are added (e.g. View BOL), extend `READ_ONLY_ALT_KEYS` + `API_READ_ONLY_ALT_KEYS` together.**
- [ ] **sched-r-01 follow-up — two other readers don't know the `-R` suffix (not changed in sched-r-01).** (a) `lib/loadTimes.ts` `DITTO_RE` (`INV\s*\d+(?:[\s-]*\d+)*…\^+`) won't treat an `INV 4639-R ^^^` row as a ditto. (b) `lib/reports/incidents.ts` `orderKey()` reduces a `4639-R` job ref to `4639`, so an incident on a replacement counts against the original order — likely intended for incident rate; confirm.

## Loading Board (v2)

- [ ] [Loading Board (v2)] **late-pickup-05 follow-up — no real "on hold" status.** A blank order ship date is the hold signal today. If holds become common, consider an explicit hold flag on jobs (board badge + suppression) instead of relying on a cleared date.
- [ ] Extract a shared `components/tv/` (freshness-clock) used by `/v2/schedule`, `/v2/loading` and (prod-d-04) `/v2/production/tv` — a third board with its own LoadingBoard-style freshness logic (2-min stale) plus a copy of ScheduleBoard's cursor hide — currently each board is self-contained. (The pixel-shift half of this item was moot as of P304; the logo-sweep half is moot as of P306 — both removed from both boards entirely. Only the freshness clock remains a duplication candidate.)
- [ ] **P263 follow-up — late/at-risk highlighting on the schedule board.** Explicitly out of scope for the first UI pass; would need a definition of "late"/"at-risk" (vs. `ship_date`? vs. status stalling?) before scoping.

---

## Logistics (v2)

- [ ] **rate-01 follow-up — Rate estimate: shared-trailer (`trailer_group_id`) orders show no estimate — split one trailer's charge across its stops if wanted.**
- [ ] **rate-01 follow-up — Rate estimate: accuracy depends on uploading each month's Seal invoice; ZIP history ages out after 180 days.**
- [ ] **pflag-02 follow-up — Price flag: add the price-check column to the CSV/print export in InvoiceResultToolbar if the team wants it.**
- [ ] **ors-01 follow-up — check BOLs generated Nov 30–Dec 14 2026 to new addresses for a missing fuel surcharge** (mileage was unavailable while ORS was down).
- [ ] **lgx-link-02 follow-up — Zone edits after a BOL exists: consider a chg `bol` alert (needs the zones PUT ported to v2).** lgx-link-02 shows only a non-blocking notice in the shipment panel.
- [ ] **ts-02 follow-up — Swap after a truck ships.** If a swap is wanted after a truck ships, revisit (ts guard = BOL lock: `POST /v2/api/bols/swap-loads` refuses in transit / delivered / archived / cancelled loads).
- [ ] **ord-pickup-01 follow-up — Logistics `ShipmentEditModal` has no Customer pickup toggle; add one only if Kevin asks.** Pickup is editable from the Orders desk full edit (`OrderEditModal`) since ord-pickup-01.
- [ ] **`loadingSheet.selfcheck.ts` "live: non-live sheet unchanged" is flaky (seen stops-02).** Failed once with equal-length, different bytes; passed on 4 reruns and on HEAD. Likely a timestamp in the PDF the `CreationDate/ModDate` strip doesn't catch. Diff the two byte strings when it next fails.

- [ ] **live-03 follow-up — Live load arrival on the dock tablet (declined for now, live-03).** The arrival time shows
  on the schedule, Job Board, Logistics and the loading sheet; Steve chose not to put it on `/v2/dock` yet.
- [ ] **mlc-05 follow-up — carrier list management in `/v2/admin`** (rename / deactivate / reorder `bol_carriers`).
  Today the only write path is the dropdown's "+ Add carrier…" (append at `MAX(sort_order) + 10`); anything else
  is a D1 console edit.
- [ ] **mlc-05 follow-up — carrier dropdown on the BOL editor** (`render_overrides` carrier field is still free text,
  as are all legacy carrier inputs, including the legacy Job Board).
- [ ] **mlc-05 follow-up — optional one-time backfill normalizing historical `jobs.carrier` spellings**
  (`XPanda truck` / `XP TRUCK` / `Xpanda Truck`, LISMA variants). Deliberately not done in mlc-05: it would fire
  bolc-01 BOL propagation, and history isn't hurting anything — the dropdown shows such values as
  "(not in list)" and saves them unchanged.
- [ ] **mlc-05 follow-up — legacy `POST /api/bol-carriers` now hits `ux_bol_carriers_name`.** Adding a name that
  already exists (any casing) returns its generic 500 instead of a friendly message. Low priority — no current
  legacy UI was found relying on it; make it reuse the existing row if it comes up.

- [ ] **mlc-01 follow-up — the v2 Delete Job port must also delete `job_load_carriers` and (live-03) `job_live_load_times`** (legacy `jobs.js` delete already does both).
- [ ] **mlc follow-up — per-load carrier display on v2 shipment rows / dock `ShippingInfoModal`.** They still show the order carrier only.

- [ ] **Loading-sheet printed flag: optional reset when an order's loads/BOLs/manifest change after print** (lgx-printed-01 follow-on).
- [ ] **Consider mirroring the loading-sheet printed state on the v2 Job Board / dock board if requested** (lgx-printed-01 follow-on).
- [ ] **dlv-02 follow-up — Carrier View and the late-pickup check should read per-load appointments from `job_load_times`** instead of parsing `jobs.delivery_time` (today they see only the summary's first weekday + time).
- [ ] **dlv-02 follow-up — multi-day orders still group under the job's single `ship_date` on dashboards**, even when `job_load_times` puts loads on different days.
- [ ] **dlv-02 follow-up — sheet rows whose suffix skips loads mis-number them.** Sequential numbering by `load_count` is the rule (suffixes are inconsistent in live data), but INV 4440 (`001-005` Mon ×5 + `009` Tue ×1, job has 9 loads) gives Tue 11:00AM to load 6. A mismatch only logs `Sheet describes N loads; job has M`. Decide whether a mismatch should skip the job or surface on the dashboard.
- [ ] **dlv-02 follow-up — a slipped order keeps its old week's schedule row, and the sync numbers it first.** Past weeks' `schedule_rows` are never pruned, so an order moved to a later week has both rows. Sequential numbering gives load 1 the stale old time; the real time goes to a phantom load past `load_count`, and no alert fires (live example: INV 4386 `take 1` Thu + `take 2` Wed → `Thurs 10:00AM | Wed 10:00AM`). Design decision needed: restricting to the newest week breaks legitimate cross-week splits after rollover. Options include: skip/flag jobs whose sheet load total exceeds `load_count`, or prefer the latest week per load. *ship-days-02 reads only the fetched weeks, so the order date ignores stale rows; per-load numbering still has this issue.*
- [ ] **dlv-02 follow-up — subscribe roles to "Delivery time changed"** in `/v2/admin` → Roles (ships with no subscribers).
- [ ] **split-days-01 follow-up — per-load ship days don't move when the order's ship date changes.** Moving an order's date leaves any `loading_assignments.ship_date` overrides behind. Today this is harmless for unsplit orders (ignored), but a split order would keep its old days. Decide: clear overrides on order-date change, or shift them by the same delta. *ship-days-01 note: per-load days now come from the schedule (`job_load_times`, mirrored by triggers). A schedule change moves them automatically; only an in-app order-date change without a schedule change still leaves them behind.* *ship-days-02: the order date now follows the schedule too, so an in-app order-date change is reverted on the next poll whenever the order is on the schedule's current/next week.*
- [ ] **ship-days-02 follow-up — surface "on hold but on the schedule".** A blank order ship date (hold) is never filled by the sync. If the sheet lists a held order on a day, nothing tells anyone. (Live case: INV 4596 sat blank while scheduled for 12/1 with its loads loaded. Steve released it by hand on 11/30.) Consider an Orders desk attention item.
- [ ] **ship-days-02 follow-up — master BOLs (`is_master_bol`) aren't re-dated** by the schedule sync. Decide the rule for trailer-linked groups whose members' days diverge.
- [ ] **INV 4386 — shipment status stuck `ready_to_ship` while its only load is `delivered`** (after the 9/29 delivered→not_started revert and the 9/30 re-delivery). Investigate the revert/redeliver path's shipment status sync.
- [ ] **tls-01: `nextShipDay` is Mon–Fri only.** Plant holidays aren't modeled, and an occasional Saturday ship
  date never appears on the Load Verification sheets.
- [ ] **tls-01: Load Verification sheet pickup can print `—` on a cold cache** when an address is beyond the
  per-request ORS warm cap (3). A reprint fills it in.
- [ ] **tls-02: Marina Foam is matched by name** (customer / ship_to_company contains "marina foam"). If the TV
  loading board or the per-order loading sheets should also hide sister-company deliveries, reuse
  `isSisterCompanyDelivery()`.
- [ ] **Invoice Analytics history date-range filter** (needs `/v2/api/logistics/flags` to accept `?from/&to`) — deferred.
- [ ] **Invoice dedup Replace isn't atomic.** `POST /v2/api/logistics/invoice`'s clean-replace
  (resolve → `DELETE FROM freight_invoice_lines` → persist) is 3 separate D1 calls, not one
  transaction — if a `persistLine` INSERT fails partway through the persist loop, the old rows are
  already gone and only partial new rows exist. `DB.batch([...])` would make it atomic but needs
  `persistLine` restructured to return a statement instead of executing it.
- [ ] **Invoice Analytics — native driving-distance for multi-stop lines.** v1 excludes `multi_destination` lines (multiple BOL tokens resolving to different ZIPs on one invoice line) from stats entirely rather than computing a real multi-stop route distance.
- [ ] **Invoice Analytics — no Seal Express sample invoice was available to validate unit D's PDF parser.** Only one real vendor sample (`26.03 Lisma Invoice Details 4611.pdf`) exists in the repo; the column-detection logic is written to the same vendor-agnostic rule the prompt specifies for both vendors, but Seal's actual layout was never exercised. Get a real Seal invoice and re-run the same end-to-end validation (parse → `extractBolTokens` → token count) before trusting it blind.
- [ ] **Unit 2 follow-up — BOL delete doesn't clean up `bol_documents`/R2 objects.** `bols/[id]/route.ts`'s new single-BOL `DELETE` matches legacy's own single-delete route exactly, including this gap: only legacy's separate bulk per-job delete branch (`bols.js:567-595`) cleans up `bol_documents` rows and their R2 objects. Deleting a BOL through the new UI (`BolViewerModal.tsx`'s BOL History panel) leaves orphaned document rows/R2 objects behind, same as legacy's single-delete always has. Not a regression, but worth fixing in both places if Steve wants it addressed.
- [ ] **Fuel surcharge uses the BOL's primary ship-to only.** Multi-stop / zoned trucks would need per-stop mileage if the carrier bills that way. (Follow-on from lgx-fuel-02.)
- [ ] **Hoist shared pdf-lib helpers** (`wrapText`, `drawRight`, `hr`, logo embed) out of `cutList.ts` / `loadingSheet.ts` into one lib. Must stay pixel-parity for the cut list. (Follow-on from lgx-loadsheet-01.)
- [ ] Backfill `load_manifest` for multi-load orders generated before lgx-loadsheet-02 is not possible (split was never stored). Those print the fallback banner until regenerated from the load builder.
- [ ] Generating a BOL from the logistics dashboard modal (job path, no load builder) for a load replaces that load's row with a null manifest. Consider carrying the prior manifest forward on regenerate-replace if it causes confusion. (Follow-on from lgx-loadsheet-02.)
- [ ] **lbz-v2-05 follow-up — zone columns can't be resized, and `_pos` doesn't move them.** `bolShared.layoutBol` places each zone column from its item's `x`/`y` and never reads `_pos.zoneColN` or `_size.zoneColN`, so the v2 editor (like legacy) moves a zone column by rewriting its item's x/y and offers no width handle. If a resizable zone column is wanted, it's a paired render change in both `bolShared.ts` and `logistics/bol-shared.js` (bilateral BOL parity).
- [ ] **`lb-ui-04` follow-up — confirm whether `bols/route.ts`'s "wrangler dev writes hit production" header comment is still accurate.** This prompt found local `next dev` (via `getCloudflareContext()`'s `getPlatformProxy`) uses a fully local, isolated Miniflare SQLite D1 emulation (`.wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite`), not a live connection to prod or the declared `preview_database_id`. This may not actually conflict with that comment (`wrangler dev --remote` does hit prod; the comment may predate the current toolchain/describe a different invocation) — flagged as needing confirmation rather than asserted wrong, and not edited (`bols/route.ts` is out of this prompt's fence).
- [ ] **Sprint Phase 3 — enable `lb-ui-05`'s deferred on-the-fly part-creation write path.** Legacy's `prefillFromJob` creates a new part via `POST /api/parts` when a line item matches nothing; this sprint's port surfaces the unmatched line as a warning instead and does not write. Re-enable once Steve has reviewed the sprint's Phase 2 integration testing and the unfenced-`/api/parts` risk (see the sprint charter's "one sprint-wide exception").
- [ ] **`lb-ui-05` follow-up — export `packEngine.ts`'s `colorForSku` instead of duplicating it.** `jobPull.ts`'s `colorForSkuId` is a byte-for-byte copy of `packEngine.ts`'s private, unexported `colorForSku` (same palette, same hash) so the job-pull preview's swatches match the eventual trailer-diagram colors. `packEngine.ts` is closed/ratchet-guarded so this prompt couldn't export it directly — worth doing in a future dedicated engine prompt to remove the duplicate. (2026-09-16: `TrailerDiagram.tsx` now renders the per-SKU colors that were already being computed — column border stripes + a per-trailer legend — so the on-screen gap this item worried about is closed; this item itself stays open, since it's about the `colorForSku`/`colorForSkuId` duplication, which is unchanged.)
- [ ] **`lb-ui-06` follow-up — Force Sizes still needs new engine work before a UI can wire it.** (Auto-downsize, the other half of this item as originally written, shipped via `lb-ui-12` — see `CHANGELOG.md`.) Step 0 re-grepped `packEngine.ts` for `forceSize`/`variant` — zero real matches (`variant` only appears as a substring of "invariant"). Legacy's remaining trailer-option toggle has no engine-side concept to bind to; scoping a `lb-engine-NN` prompt for forced-size logic is a prerequisite, not a UI task.
- [ ] **`lb-ui-06` follow-up — `PackOptions.isFlatbed` is declared but never read anywhere in `packEngine.ts`.** Reserved, not implemented — confirmed by grep before this prompt wired anything. If flatbed strap-orientation logic (legacy: `load-builder.html:1444-1516`) turns out to matter, it needs engine work first; do not add a UI toggle for it until the engine reads the field.
- [ ] **`TrailerDiagram.tsx` has no runner visualization** — `lb-ui-06`'s runner-height control is real (it changes `packOptions.runnerHeight` and the header text notes `· N" runners`), but the diagram itself draws nothing for it. Legacy draws a brown runner strip under every stack plus a "▬ N″ runners" legend, both on-screen (`load-builder.html:1083`/`1108`) and in print (`:1149`/`1158`). Out of `lb-ui-06`'s fence (`TrailerDiagram.tsx` isn't in it), but matters for `lb-ui-08` (print/export parity) — name it now, build it there.
- [ ] **`lb-ui-08` follow-up — `CustomizeEditor.tsx`'s Print/Export button never gets an invoice number**, unlike `LoadPlanView.tsx`'s (which has `fixture.invoiceNumber` free in scope). Threading a per-trailer invoice number into edit mode would need a new prop through `CustomizeEditorProps` for one cosmetic PDF-subtitle field — skipped as out of proportion to this prompt's scope; not a functional gap (the PDF still generates correctly, just without the INV# line in edit mode). lb-ui-13 note: `LoadPlanView` now holds per-trailer `bolNumbers`, so the fix is threading `bolNumbers[i]` through as that one prop.
- [ ] **`lb-ui-10` follow-up — CSV paste-import deferred.** Legacy's SKU tab has a real copy/paste-import feature (`toCSV`/`fromCSV`, `load-builder.html:548-571`, wired to N sequential `/api/load-builder-skus` POSTs via `importSkus`). Not ported: N sequential writes to production with no dry-run and no undo is exactly the class of action the sprint charter's "one sprint-wide exception" section says needs Steve directly involved, not something to ship unsupervised. `partsLibrary.ts`'s Part C spec allowed deferring this explicitly.
- [ ] **`lb-ui-09` follow-up — `bolShared.ts`'s new `loadingDiagramPdfBytes` merge option has no live combined-PDF caller.** Same status as its sibling `packingSlipPdfBytes`, which was ALSO found to be dead code this session (`bolDomGlue.ts`'s `buildCombinedBolPdf` does its own separate packing-slip merge and never threads either option through `generatePdf`). Both are proven correct by `bolShared.selfcheck.ts`'s `runBolSharedPdfMergeSelfCheck` and ready for a future prompt that brings `bolDomGlue.ts`/`BolViewerModal.tsx` into scope to actually wire them into the live "View BOL" combined-packet render.
- [ ] **`lb-ui-09` follow-up — no dock assignment exists yet for a load-builder-sourced BOL, so `trailerNo` starts blank on every trailer** (the planner fills it in by hand during the BOL form). Once a load is dock-assigned (loading dashboard, a separate v2 unit), there's no automatic link-back to pre-fill a BOL generated from Load Builder before that assignment happens — expected given the two flows aren't sequenced together yet, named here in case Steve wants that connected later.
- [ ] **`lb-ui-07` follow-up — no "add a trailer from nothing" entry point.** `pack()` never emits a zero-row trailer, `TrailerDiagram`'s "Edit…" button has nothing to render against when `plan.trailers.length === 0`, and this prompt's locked operation list has no "add trailer" op. Matches legacy's own manual-editor limitation (it only ever opens against an existing trailer) but is worth naming since `lb-ui-06` made small/zero-fit presets more reachable. The from-scratch build path (`addRow`/`addColumn` from an empty shell) is verified headlessly and works — only the UI entry point is missing.
- [ ] Dissolve doesn't recompute `packEngine.ts`'s tall/narrow `"[stability: ...]"` rationale note for a receiver column it newly makes tall/narrow — that logic lives inside closed `packEngine.ts` (`applyStabilityWarnings`) and dissolve only preserves an existing note, it doesn't add a new one.
- [ ] **PXXX-c finding — `?assignment=` deep link can't reach an `archived` row.** The
  `include_archived=1`/`showAll=true` fetch-and-filter widening the deep-link resolver applies
  covers every Overview/Team View grouping except `loading_status === "archived"`, which matches
  no section filter in either view, so an archived target still renders nothing to scroll to or
  highlight. Legacy dodges this because it opens the Shipping Info modal directly (no DOM
  membership needed); this port's scroll+highlight approach (a deliberate -b deviation, see
  above) can't. Not fixed here — flagged for Steve alongside the `?shipment=` gap.

### Standing Logistics Backlog

- [ ] **P332 follow-up — periodic reconcile/health-check for orphaned loading cards.** Consider a
  lightweight periodic job that flags any job whose non-archived `loading_assignments` count exceeds
  its `load_count`, so future regressions in the reconcile/backfill/adopt paths surface proactively
  instead of silently accumulating orphan `awaiting` cards again.
- [ ] **P271 follow-up — `loading_assignments.archived_at`.** Apply the same orthogonal-archive
  treatment (P271) to `loading_assignments.loading_status = 'archived'` (site L24 in
  `status-write-site-inventory.md`) — same two-facts-one-column defect, but lower-stakes since the
  stage timestamps (`delivered_at`/`in_transit_at`/`loaded_at`) survive the overwrite independently.
- [ ] Load builder: make initial calculated load view larger, include the stacks visually
- [ ] **P443 follow-up — consider removing the now-vestigial COMPACT LOAD button.** Compaction is
  automatic on move (P443) and on APPLY; the manual button is largely redundant now.
- [ ] **lbz-pack-02 follow-up — a zone whose entire cart gets absorbed by `fillBoundaryGap` (zero
  dedicated rows, pure gap-fill sliver inside another zone's row) can have its zone-strip band and
  label silently dropped.** Found via harness while root-causing the lbz-pack-01 follow-up #3 label
  regression (CHANGELOG) — reproduces on the ORIGINAL pre-lbz-pack-01 packing logic too, so it's not
  new, just newly noticed. `buildTopViewSVG`'s zoned-strip clamp (`drawStartX = Math.max(seg.startX,
  prevEndX)`) assumes each zone's `zoneSegments` extent is roughly its own contiguous territory; a
  zone with no dedicated rows has an extent that's a strict subset of its host row's zone, so once
  the host zone (sorted first by `startX`) claims the full range, the sliver zone's clamped width is
  zero and `svgZoneLabel` never renders. Would need `buildZoneSegmentsFromRows`/the band-clamp to
  treat a gap-filled sliver as belonging to its own zone's band even when it shares a row, not a
  "just change zone order" fix — deliberately not attempted alongside follow-up #3.
- [ ] **lbz-pack-01 follow-up — Load tab SKU-quantity picker isn't zone-aware.** The Load tab's
  SKU picker (+/−/qty input, ~load-builder.html `buildSkuCard`) assumes one `state.cart` entry per
  SKU (`state.cart.find(c => c.skuId === s.id)` and the +/−/qty handlers all `.map` over every
  entry matching that `skuId`). A zoned job can produce multiple cart entries for the same SKU
  (one per zone, keyed `skuId|offloadSeq|zoneLabel`), so adjusting quantity for that SKU via the
  picker touches every matching zone entry at once instead of just one. Needs a zone-aware picker
  (group by zone, or disable direct qty edits for multi-zone SKUs) — out of scope for lbz-pack-01,
  which only had to wire prefill/wrapper/rendering/customize/save/BOL-handoff.

### BOL Issues

- [ ] **bol-lock-01 follow-ups — viewer/server lock divergence edges.** (a) Both viewers read loading
  assignments behind `logistics.loading` view; a user with BOL access but not loading access falls back to the
  job-level lock in the viewer (stricter than the server, so never unsafe, but in-transit jobs hide Edit for
  them). (b) Legacy `/api/loading-assignments` hides customer-pickup jobs, while the server lock and v2
  `?job_id=` don't filter by method; a stale assignment row on a customer-pickup job could make legacy show the
  fallback lock where the server applies the per-load rule. Consider a dedicated per-BOL `locked` flag on the
  `/api/bols?job_id=` response so viewers use the server's answer directly.
- [ ] **Trailer override shadowing (bolc-01 follow-up).** A `render_overrides.trailerNo` set in the BOL editor shadows trailer back-writes (see `_worker.js/routes/loading.js` comment near the trailer back-write). Same class as bolc-01/02; evaluate promoting it the same way.
- [ ] **P316 follow-up — editable Scrap Pickup toggle in the BOL compose form.** Currently derived
  from the job's `scrap_pickup` only (`'YES' → is_scrap_pickup: 1`); no manual override at compose
  time.
- [ ] **P241 follow-up — manual relink of unrecoverable orphaned BOL job links.** After running `backfill-bol-job-id.sql`, the verification query reported 84 rows still with `job_id IS NULL`: 52 are pre-P170 rows with no `bol_group_id` (can never be auto-relinked — no recovery key exists); the other 32 (13 distinct `bol_group_id` groups) have a group key but *every* row in the group is orphaned — no sibling had a `job_id` to inherit, so the backfill's sibling-inheritance logic couldn't apply. Needs manual investigation per group/job to relink (or accept as permanently orphaned if the source job can't be identified).
- [ ] **BOL print rendering bug** — when printing the BOL directly (without downloading), the "N" from "Bill of Lading No" and the "S" in "Customer Signature" are clipped/hidden. Likely the same unembedded-template-font substitution bol-print-01 fixed (templates re-saved with fonts embedded) — re-check during the bol-print-01 normal-print acceptance test and close if gone.
- [ ] **bol-print-02 — draw BOL QR as a single path (merged runs) instead of per-module rectangles; latent print-seam risk.** Both `bol-shared.js` and `bolShared.ts` (bilateral parity).
- [ ] **bol-print-01 follow-up — BOL PDF size.** Template fonts are still duplicated per page (one `copyPages` per record), and v2 `buildCombinedBolPdf` copies three `generatePdf` outputs into one packet, so Liberation Sans lands 3× (3-copy, 2-record packet ≈ 2.76 MB). If size matters (email attachments), render all three copy passes into one document, or load each template once.
- [ ] **bol-print-01 follow-up — BOL Email size cap.** A single embedded-font driver BOL is ~1.2 MB (was ~292 KB), ~1.6 MB base64 in `logistics/bol-email.html`'s attachments, so one Resend send (40 MB cap) now fits ~25 BOLs (was ~100). If a day exceeds that, chunk the send or share one font-embedded document across attachments. Sender is now v2 (`/v2/api/bol-email/send`, client `BolEmailQueue.tsx`) since bem-02.
- [ ] **bol-print-01 follow-up — layout-font cache pins the fallback.** `getLayoutFonts()` (both sides) caches its result, so one failed body-font fetch keeps editor measurement on Helvetica for the session even though the byte loader retries. Low impact (metrics differ only by kerning).
- [ ] **bol-2col-01 follow-up — INV 4487's BOL.** Regenerate/re-edit INV 4487's BOL once bol-2col-01 is live;
  its existing `_pos.commodity` nudge (dy −42) will apply to the left column — double-click the handle to reset
  if it lands low.
- [ ] **bol-resize-01 follow-up — commodity auto-tier ignores a resized width** (tier still measured at default width);
  revisit if floor narrows commodity boxes often.
- [ ] **bol-resize-01 follow-up — unstyled commodity overflow false positive.** With no box size set,
  `measureStyledField("commodity", …)` still scales from `COORDS.commodity`'s 13/28 rather than the auto tier the
  renderer uses, so 10 unstyled lines measure 280pt > 216 and the amber outline shows on a box that fits.
  Warning-only, predates bol-resize-01; a correct fix needs the tier (or the column tier) passed into the measure.
  Both files.
- [ ] **Template editing rule** — any future BOL template edit must be re-exported with text outlined (`gs -sDEVICE=pdfwrite -dNoOutputFonts`); Google Docs exports reintroduce name-colliding subset fonts. (bol-print-03)

---

## Job Board

- [ ] **Load Builder could pack a trailer group by stop order** (last stop loads first, at the wall). Scope only if Steve asks. (from stops-01)

- **Legacy `.btn` elements ignore the `hidden` attribute (found jb-16).** `.btn { display: inline-flex }` in `shared/components.css` beats it, so anything shown/hidden that way stays visible. The Classic board's cases left with it (jb-09); the legacy pages still importing `components.css` weren't checked for `.hidden` toggles. Likely one line, `.btn[hidden] { display: none; }`, but it changes what users see across every legacy module, so check which buttons disappear first.
> Items mentioning the job form/job card target v2 (`/v2/orders` entry, `/v2/board`); the legacy board is retired (jb-09).

- [ ] Assignments still go through legacy /api/jobs/:id/assignments — port to /v2/api/orders/:id/assignments with the shell/worker phase.
- [ ] **Taper-aware dimension parsing downstream (from slip-parse-06).** `thin>thick` dims (parser output and the
  hand-entered rows already in D1) are read by `parseFloat` on the first token. As a result:
  - legacy `parseDimensionString` / `parseDimensionValues` (load builder + part match) treat `2.5>4”` as 2.5";
  - v2 `jobPull.ts` `parseDimensionString`, `partMatch.ts` `parseDimensionValues`, and `bdft.ts` `bdftPerPiece` do
    the same.

  Decide and implement: thick end for stack height / load planning / part match, mean thickness for BDFT. Also
  normalize the legacy hand-entered `4-5.5”` / `4">5.5”` variants. Note that `TAPER_RE` misses the `-` form, so those
  jobs aren't flagged as taper in the cutting queue.
- [ ] HB nester is hole-pattern-agnostic and floor-stock uncut chunks are job-level (not per
  8/10-hole) — confirm with the floor whether chunks are holed before slicing; if so, nest + net
  per hole pattern.
- [ ] **P387 follow-up — alias table for made-to-order / customer-worded parts.** Packing-slip
  match audit corpus still has unresolved lines needing a dedicated alias table (Spa Cover `ITEM#`
  keys, block variants, laminate) — separate prompt, not touched by P387/P389.
- [ ] **P387 follow-up — HB base lines with no stated thickness (21 in corpus).** Left unmatched
  by design in P387; decide handling (default thickness? flag for manual review?).
- [ ] Re-run Lob ship-to address verification (P249) at BOL generation time, in case the ship-to was edited after job save without re-triggering verification, or verification wasn't yet available for older jobs.
- [ ] Surface ZIP+4 (`ship_to_standardized.zip4`, captured by P249's Lob verification) onto the printed BOL.
- [ ] **Lob verification: act on diagnostic outcome from P255.** P255 added `key_mode`/`error_detail` observability but changed no verification behavior. After deploy, Steve must save a job with a known-good address and read the browser console: `key_mode: 'test'` → swap the Worker secret to a `live_` key (hypothesis confirmed, no code change needed); `key_mode: 'live'` + `reason: 'lob_error'` → read `error_detail`'s Lob HTTP status (401 bad key / 429 rate limit / 5xx outage) and scope a follow-up fix from there; `key_mode: 'live'` + `no_match` on a verified-correct address → escalate to Lob (data/account issue, not a code bug).
- [ ] **P254 follow-up — real `street2` form input.** P254 stopped the job form from hardcoding a blank `ship_to_street2` on every save (it now only ever writes a Lob-suggested value), but there is still no manual suite/unit-line input on the job form. Add one if the Lob flow shows manual entry needs it (e.g. addresses with a suite # that Lob doesn't split out).
- [ ] Create packet feature with Bill of Materials (BOM)
- [ ] Recurring jobs / job templates — "duplicate as template" or "create from previous" for repeat customers (e.g. DiversiTech, All Florida Weatherproofing)
- [ ] Label printing — UL labels (DiversiTech labels shipped in P421)
- [ ] P421 follow-up — real BATCH numbers on DiversiTech labels once production batch tracking exists (currently a hard-coded constant, `40F26267N` since dtl-batch-01; `cutting-pilot/src/lib/diversitechLabels.ts`; the legacy copy is archived since jb-09)
- [ ] P421 follow-up — licensed CG Triumvirate Condensed Bold TTF + fontkit embed for DiversiTech labels, to exactly match the Labelife source (currently `StandardFonts.HelveticaBold`)
- [ ] P421 follow-up — wire DiversiTech label generation into job creation (currently print-on-demand from the job card only)

**Holey Board chunk engine follow-ons (P379 shipped the backend foundation; P381 closed the
order-entry chunk UI; P382–P384 closed v2 chunk consumption — unit flip, manager override,
schedule badge):**
- [ ] Explicit clear-to-geometry control on the HB override input (`PartsPanel.tsx`'s guillotine
  chunk-target field has no empty/clear affordance yet; the backend already supports
  `qty_target: null` via `hb-chunk-override`).
- [ ] When the hole-cutter dashboard reaches the floor, switch `/v2/schedule`'s chunk display from
  required to on-hand vs cut (`hc_slots`).
- [ ] **hbplan-01 follow-up — drop the dormant auto-nest chunk page** from the v2 cut list once floor adoption
  of custom chunk lists is confirmed (Steve's call). The auto nest stays the fallback until then.

---

## Admin / Platform

- [x] **nav-01 — grouped top nav (dropdowns) in `PlatformHeader`.** Five groups (Orders · Logistics · Floor ·
  Tools · Quality) + an Admin gear; the `/manufacturing/` link left the nav. Shipped items in CHANGELOG → Admin / Platform.
  home-01: a click on a hover-opened group menu now pins it (moving the mouse away no longer closes it; a second click
  does). Keyboard and touch unchanged.
- [x] **skel-01 — skeleton loading: shared kit + the main boards.** `components/skeleton/` (`.skel` pulse,
  `SkelBar` / `SkelRegion` / `SkelTiles` / `SkelTable` / `SkelCards`, `useShowSkeleton`) on the Job Board,
  Logistics, QC, BOL email queue, Dock board, Dock tablet, Carrier View and Admin. Shipped items in CHANGELOG → Admin / Platform.
- [ ] **skel-02 — move the existing skeletons onto the kit and cover the rest of the pages.** Files that still use a raw
  `animate-pulse` for loading after skel-01 (34): `app/HomePage.tsx`, `components/home/ManagerPanels.tsx`,
  `app/cutting/CuttingBoard.tsx`, `app/cutting/crosscutter/ChunkBoard.tsx`, `app/notes/ShiftNotesBoard.tsx`,
  `app/production/ProductionBoard.tsx`, `app/production/BeadView.tsx`, `app/production/HistoryView.tsx`,
  `app/production/SilosView.tsx`, `app/production/schedule/ScheduleEditor.tsx`, `app/production/tv/ProductionTvBoard.tsx`,
  `app/reports/crosscutter/CrossCutterReport.tsx`, `app/reports/cutting/CuttingReport.tsx`,
  `app/reports/incidents/IncidentsReport.tsx`, `app/reports/scrap/ScrapReport.tsx`, `components/loading/LoadingBoard.tsx`,
  `components/logistics/InvoiceAnalytics.tsx` (an indeterminate progress bar, not a skeleton), `components/marina/CutSheetSetup.tsx`
  (2 skeletons + a pulsing "Reading page…" line), `components/marina/MarinaJobDetail.tsx`, `components/marina/MarinaJobList.tsx`,
  `components/marina/PartInspect.tsx` (skeleton + a pulsing "Opening the cut sheet…" line), `components/marina/ReworkQueue.tsx`,
  `components/orders/desk/OrderDesk.tsx`, `components/orders/desk/RecentOrders.tsx`, `components/safety/SafetyHub.tsx`,
  `components/safety/TrainingRecords.tsx`, `components/safety/PersonHistory.tsx` and `components/safety/TrainingBlock.tsx`
  (pulsing "Loading" text), `components/schedule/ScheduleBoard.tsx`, `components/schedule/InteractiveScheduleBoard.tsx`,
  `components/schedule/TodaysAssignments.tsx`, `components/tasks/DailyTasks.tsx`; pop-ups (out of scope by decision, listed
  for completeness): `app/production/LotTraceModal.tsx`, `components/tasks/RepeatableListModal.tsx`. The four Reports
  pages' KPI rows can move to `MetricTile loading` (the prop is in; their `value={undefined}` still means "no data").
- [ ] **Nav badges (e.g. BOL email queue count)** — needs a cheap count endpoint; not in nav-01.
- [ ] **nav-01 follow-up — real-name check at 768.** The user name is hidden between `md` and `lg` so the row fits
  at 768 whatever the name's length; Steve to confirm on a floor tablet that nothing else needs it there.
- [ ] Remove temporary `pages.dev` → `xpandaops.com` redirect from `_worker.js/index.js` once all internal links/bookmarks confirmed updated.
  Decision 2026-10-05: hold until access logs confirm no traffic on the pages.dev
  host (Pages analytics filtered to that host, or a temporary log line + wrangler tail).
- [ ] Dashboard KPIs / metrics panel — homepage widget showing jobs by status, BOLs generated this week, shipments pending/in-transit/delivered, most-used parts *(adds new endpoints)*
- [ ] **JS-built table/card content doesn't re-render on language switch (`xpanda:langchange`)** — found 2026-09-04 during the Reports i18n phase (advisor-flagged), but present across every module this sweep has touched so far. `shared/i18n.js`'s `apply(root)` walks `[data-i18n]`/`[data-i18n-attr]`/`[data-i18n-placeholder]` and re-runs on `xpanda:langchange`, but rows/cells built by JS via `innerHTML`/template literals at data-load time (Job Board's `renderList`/`buildCard`, Manufacturing's cut-list rows, QC's dynamically-built rows, Reports' `renderTable`/`sessionsTable`/`cutItemsTable`/invoice groups, etc.) carry no `data-i18n` nodes at all — a language switch after data has loaded leaves that content frozen in whichever language was active at render time until the next reload/refetch. Two narrower instances of the same root cause (a rebuilt placeholder `<option>` losing its tag) were fixed directly in Reports (`incidents/list.html`, `cutting/index.html` — see the i18n sweep bullet above), but the general case — full tables/cards — needs a platform-wide fix, not a per-page patch: likely a shared `xpanda:langchange` listener convention that re-invokes each page's own render function. Revisit once the sweep reaches full-module coverage; not blocking since content is correct on load and after any refetch.
- [ ] Legacy pages (shared/tokens.css) may have the same on-color misuse — audit separately. (ui-tokens-01: `color: var(--danger-text)` appears in `shared/components.css`, `logistics/logistics-shared.css`, `account/password.html`.)
- [ ] v2-wide flat styling pass — shared `Modal.tsx` (`rounded-2xl`/`shadow-xl`), `PlatformHeader`, and other boards to the dock-01 standard (≤4px radius, no decorative shadow).

---

## Infra / CI-CD

- [ ] D1 triggers now exist (`trg_*shipday*`: `trg_jlt_shipday_ins/_upd/_del`, `trg_la_shipday_ins`). Any future rebuild of `job_load_times` / `loading_assignments` must recreate them; see `DB_Migrations/ship-days-mirror.sql`. (ship-days-01)
- [ ] Unknown legacy `/api/*` paths return the home page (200) because there's no `404.html`. Add a JSON 404 in the shell/worker phase. (Found in ui-44-01.)
- [ ] **P446 follow-up — repo-wide CRLF/LF working-tree drift, masked by a stale git index
  stat-cache.** While fixing P446, found ~13 files (`_worker.js/lib/core.js`, `push.js`,
  `routes/{admin,auth,bols,loading,notifications,qc,reports}.js`, `jobs/jobs-header.js`,
  `jobs/packing-slip-parser.js`, `logistics/logistics-header.js` — likely more, this list came
  from a partial scan) whose on-disk content is CRLF-terminated while the committed `HEAD` blob is
  LF-only. Confirmed content is otherwise byte-identical (no hidden uncommitted edits) via
  `git hash-object <file>` vs `git rev-parse HEAD:<file>`, then diffing with CRLF stripped from
  both sides. `git status`/`git diff` report these files clean because the index's cached stat
  entry (size/mtime) happens to match the current CRLF-on-disk size, so git skips re-hashing —
  it's "racily clean," not actually clean. The trap: any edit that changes a file's byte size
  busts that stale cache and makes git suddenly diff the *entire* file (every line touched),
  burying the real change. Low priority (cosmetic, no functional risk — JS doesn't care about line
  endings) but worth a deliberate one-time normalization pass (pick LF, since that's what `HEAD`
  already stores) so future edits to these files produce clean diffs. Do this as its own prompt,
  not bundled with a feature change, so the normalization commit is easy to skip over in `git
  blame`.

---

## Production / Manufacturing

*(Cutting Dashboard legacy shipped — see `CHANGELOG.md`.)*

### Cutting v2 React pilot (`cutting-pilot/`)

- [ ] Block-calc: per-setup 2D cut diagram (port the legacy Canvas render) — optional polish.
- [ ] Block-calc: optional per-setup secondary/scrap nesting (small parts into a big part's block remnants) — the old single-part secondaries feature, re-expressed per setup, if yield demands it.
- [ ] Cutting route is tribal knowledge (supervisor decides which line cuts which axis; Main Line can chunk, Blue Line can run standalone). Consider capturing the route on the job so chunk/part targets stop depending on unwritten context.
- [ ] Material-consumption capture at line-complete — needs a job→block_inventory link + on-hand block picker (block_consumption_log decrements real stock)
- [ ] Cut-list photo polish if asked: multi-photo per session, lightbox zoom, delete/replace, retention cleanup
- [ ] Wire notifications into v2 cutting (v2 dispatch now exists: `src/lib/push.ts`, carrier-04; triggers: job-done, andon/flag-for-help)
- [ ] Wire "Blocks / chunks required" in the Parts slide-over once block-calculator BOM feeds cutting_lines.qty_target
- [ ] Units/hour throughput once qty entry is routine (qty_done_delta + qty_target) — pair with first-pass yield
- [ ] Throughput/time-tracking report surface (per-line bottleneck rollups across jobs/date range) if a separate analytics view is wanted beyond the on-board badges
- [ ] Cutting v2: port the settings gear into `PlatformHeader` (deferred from P212). The notifications-bell half shipped in notif-bell-01 (`NotificationBell.tsx` mounts the shared `/shared/notif-bell.js`).
- [ ] Block-calc engine landed as a pure module in P228 (`blockEngine.ts`) + save route + `blocks_needed`; the operator calculator screen is the blk series (blk-01 shipped `/v2/blocks/calculator`, blk-02 shipped diagrams/print/XLSX; blk-03 cutover open). Remaining: the planner screen (P229), non-taper chunk model, per-job block-dimension defaults, regenerate-on-change.
- [ ] Taper blocks-needed (materials pull): compute `ceil(chunks ÷ chunks-per-block)` once a chunks-per-block datum exists.
- [ ] Verify the live `job_line_items.dimensions` taper format matches the P227 regex; widen if needed.
- [ ] Structured taper/chunk geometry capture (chunk L×W×H + kerf) to compute yield instead of manual entry.
- [ ] First-pass yield (v2) — blocked on native scrap DB (defect denominator)

---

## Scrap Database (native) · SHIPPED qc-04 — scrap_events

> Move scrap off the Google-Sheets mirror (`mirrorScrapLogToSheet`) onto a first-class platform
> database. Becomes the persistence target for the v2 CompleteLineModal scrap section.
- [ ] qc follow-up — scrap capture on the Cross Cutter / Hole Cutter board (ChunkStopModal), if the floor wants it.
- [ ] qc follow-up — consider making scrap an explicit answer ("No scrap" or entries) at Mark Complete once operators are used to it.
  - Evidence (rpt-04 empty state): Oct 20 → 23, every board Stop / Mark Complete skipped scrap. Pair the "No scrap" answer with Steve's floor training.
- [ ] Steve: delete the SCRAP_MIRROR_URL secret from the legacy Pages project and archive the "xpanda_scrap_mirror" Apps Script.

---

## Manufacturing ERP add-ons (icebox — fold in opportunistically)

- [ ] Andon / flag-for-help button on a line → notifies supervisor (first real consumer of v2 notifications)
- [ ] Downtime reason codes when a line stalls (material wait / changeover / machine) → OEE foundation
- [ ] QR/barcode clock-in to a job (glove-friendly floor input)

---

## QC

### Marina Foam inspection — own page at `/v2/qc/marina` (marina-01 schema + `qc.marina` gate shipped)

Admins only for now (no permission seed); Steve grants `qc.marina` to a role in `/v2/admin` → Roles when ready.
Scope: `Prompts/marina-scope.md` + `Prompts/marina-scope-update-2026-10-22.md` (the update wins: own page, not a `/v2/qc` tab).
Fully decoupled from jobs/orders/parts/Drive/native scrap. Run sequentially (shared CHANGELOG).

- [ ] Fraction misses on new cut sheets: when one happens, add that PDF's text dump as a `lib/marina/fixtures/` fixture and fix `cutSheet.ts` against it (stacked numerator/denominator is the likely case).
- [ ] Phase 2: marina-08 — `DB_Migrations/marina-intake.sql` (`marina_intake`, `message_id` UNIQUE) + separate Email Worker (`xpanda-marina-intake/`, postal-mime, same `DB` + `BOL_PHOTOS`): accept only original sender `@marinafoam.com` via Steve's Gmail forward, PDFs → R2 + `marina_files` (job_id NULL), drop `*.zip`, kind pre-classified by filename, Gmail forwarding-verification passthrough. MIGRATION-GATED + Steve's manual steps (verify no MX on xpandaops.com, Email Routing `marina@` → Worker, Gmail forwarding address + filter `from:piper@marinafoam.com has:attachment`). Decide CI path filter vs manual deploy at prompt time.
- [ ] Phase 2: marina-09 — Inbox section on `/v2/qc/marina`: file → job(s) (one per cut-sheet filename; drawings attach to same-email jobs), kind flip, "Replace file on job X" on revision (supersede; dims stay locked if measured), ignore. No auto-setup — Steve confirms. After 08 is live and a test email lands.
- [ ] marina-09 attaches inbox files to a job via `PATCH /v2/api/qc/marina/files/{id}` `job_id` (marina-02 PATCH takes only `kind` / `superseded`).
- [ ] Consolidate the three private pdf.js loaders (`packingSlip.ts`, `parseInvoicePdf.ts`, `bolEditorEngine.ts`) onto `lib/pdfjs.ts` (marina-04 added the shared `loadPdfJs` / `countPdfPages`).
- [ ] Marina job search once the list grows (marina-04 list has an Open | Complete toggle only).
- [ ] Marina setup: tap a dim on the rendered page to pick it (if the chips prove ambiguous on the floor).
- [ ] Marina candidate — printable inspection record per job.
- [ ] Marina candidate — per-dim tolerance override, if a print ever specifies one.
- [ ] Marina candidate — surface Piper's email body (ship dates, "hold off" notes) on the job header (already stored in `marina_intake.body_text`).

---

## Safety

*(No open items — the port and its follow-ups live under v2 Migration — Legacy Retirement → Safety.)*

---

## Reports

- [ ] **P391 follow-up — Cutting report: qty per cut** (`cutting_line_progress.completed_qty` /
  `cutting_sessions.qty_done_delta` currently unpopulated) for true throughput totals.
- [ ] Reports copy cleanup
- [ ] Consistent subtitles across report pages
- [ ] Inspection trends report
- [ ] Customer drill-down report (if needed)
- [ ] Add additional incident fields if Google Sheets / Apps Script evolves

---

## Icebox — revisit only if triggered

> Items here are recorded, not scheduled. Each one is conditional ("if the carrier asks",
> "if it comes up on the floor", "optional"). Pull an item back into its module section only when
> its trigger actually happens. Tags show the section each item came from.

- [ ] [Production Log (v2)] Manual silo correction to a new lot sets `density` NULL, so that fill's `full` event doesn't
  count toward expansion schedule progress. Revisit if managers correct fills in practice.
  (found in prod-d-02)
- [ ] [Production Log (v2)] History date filter is on sheet log_date; a sheet spanning midnight files all its
  rows under its start date. Revisit only if it matters in practice.
- [ ] [Production Log (v2)] Deleting an expansion/molding row does not roll back silo state (e.g. deleting the batch
  that started a fill leaves the silo `filling`). Currently fixed via manager silo correction;
  revisit if it happens in practice.
- [ ] [Carrier View (v2)] **carrier-05 follow-up — Schedule tab: add a Next-week view if Seal asks.** The data is
  already available (the second tab from `currentAndNextShipWeekTabs`).
- [ ] [Carrier View (v2)] **P368 follow-up — per-bay dock instructions (deferred).** The appointment/ETA half shipped
  in carrier-03 (appointment, drive time, suggested pickup on each tile). Revisit dock
  instructions if the carrier asks.
- [ ] [Shift Notes (v2)] **P359 follow-up — v2 activity-log parity for notes.** `logActivity()` is legacy-worker-only;
  v2's `/v2/api/notes` POST/mark-viewed don't write to the shared `activity_log` table. DELETE now logs
  (`delete` / `shift_note`) as of notes-del-01; POST and mark-viewed still don't. Revisit if
  Steve wants an audit trail for shift notes.
- [ ] [Manufacturing / Cutting (React pilot)] **Block-nesting width step-down end-cap view** (deferred unless testing requires) — P411's
  `ChunkElevation.tsx` surfaces width step-downs only in the table's `Part W×L` column; a true
  end-cap (front-face) diagram is a follow-on, not built here either.
- [ ] [Manufacturing / Cutting (React pilot)] Taper Cross Cutter chunk auto-derivation (`taper_yield`) no longer feeds any board — Cross
  Cutter tasks are now assigned manually on `/v2/cutting/crosscutter`. Revisit if auto-derivation is
  wanted there.
- [ ] [Orders (v2)] Cut list sign-off block is English-only (PDF excluded from i18n by design) — add
  Español/Kreyòl labels if floor feedback asks for it. (Follow-on from cutlist-01.)
- [ ] [Orders (v2)] Promote the Job Board's `StatusModal` to `StatBreakdownModal`-style breakdown parity with the
  logistics KPI tiles, if wanted (board-ui-01 kept `StatusModal` as-is).
- [ ] [Loading Board (v2)] **late-pickup-02 follow-up — edited `delivery_time` doesn't re-alert.** `late_pickup_notified_at` is never reset, so if an order's `delivery_time` is edited after it already alerted, a re-slipped pickup won't notify again. Revisit only if needed.
- [ ] [Loading Board (v2)] **late-pickup-01 follow-up — no pickup when drive time isn't cached.** The TV board reads `geocode_cache` only (never ORS); a bay load whose address the Carrier View never warmed shows no pickup and can't go late. Revisit only if that turns out to happen on the floor.
- [ ] [Loading Board (v2)] **P263 follow-up — per-day totals on the schedule board** (load count / bdft sum per `DayColumn`) if useful once the board is in daily use.
- [ ] [Loading Board (v2)] **P261 follow-up — no `UNIQUE(invoice_number, ship_week, day_of_week)` on `schedule_rows`.** The 1/5 migration didn't add one, so the poller's upsert is done in application code (select-then-insert/update) rather than SQL `ON CONFLICT`. Works fine at 15-min-cron scale, but if `schedule_rows` ever gets a second writer, add the unique index and switch to a real upsert.
- [ ] [Carrier View (v2)] **carrier-03 follow-up — ORS driving time is car-profile.** Revisit an HGV profile or tune the
  1-hr buffer after a few weeks of real pickups.
- [ ] [Logistics (v2)] **Shipment Dashboard Distance/ETA — extract shared geocode-cache orchestration if a 4th
  consumer appears.** `resolveOrigin`/`resolveDestRoute`-style cache read/write logic is now
  duplicated three times (`invoice/route.ts`, `invoice/resolve-line/route.ts`,
  `shipments/distances/route.ts`), each a deliberate self-contained copy to avoid risking the
  live invoice-ingest path. Fine at 3; revisit if a 4th consumer needs the same pattern.
- [ ] [Logistics (v2)] **Shipment Dashboard Distance/ETA — `driving-hgv` truck-profile lane.** Today's
  miles/duration use ORS's `driving-car` profile (free-flow, no traffic) for both Invoice
  Analytics and the Distance/ETA field, labeled accordingly in the UI. A truck-accurate
  profile would need its own cache columns/keys (can't reuse `miles_from_origin`/
  `duration_sec_from_origin`, which are car-profile) — deferred until Steve wants it.
- [ ] [Logistics (v2)] **Shipment Dashboard Distance/ETA — optional Calendar-view warm pass.** Calendar view
  and List's "Show All" deliberately never trigger ORS resolution (cache-only display) to
  avoid an unbounded cold-cache loop; they'll only show real values once the default List +
  This-Week view has warmed those addresses. Revisit if Steve wants Calendar to populate
  independently (would need its own bounded/paginated warm strategy, not a blanket unlock).
- [ ] [Logistics (v2)] **Invoice Analytics — manual "Resolve unmatched" is single-destination only.** The Resolve
  popup (Upload + History) collapses a multi-destination line to one BOL # + one address, which
  discards the originally extracted BOL tokens (`bol_numbers` becomes a single-entry array). Fine
  for a genuinely single-stop line that failed to auto-match; a manually "resolved" multi-stop
  line loses its other stops. Revisit if this turns out to matter for a real multi-destination
  unmatched line.
- [ ] [Logistics (v2)] **History: multi-invoice month header polish.** `/v2/api/logistics/month`'s fallback invoice
  header for a month with >1 distinct invoice (`vendor: "Multiple"`, `invoiceNumber: "<n> invoices"`,
  `invoiceDate: <month>`) is untested against a real multi-invoice month — today there's exactly 1
  invoice/month. Revisit `MatchRateBanner`'s rendering of that fallback once a month actually holds
  several invoices. **inv-month-01:** months are now bucketed by service month (ship dates), so late
  invoices will share a month with on-time ones sooner — September holds only SE 5046 today, but this
  fallback header will be exercised soon.
- [ ] [Logistics (v2)] **Financials tab: vendor breakdown widget** — deferred until multi-vendor data exists (currently 1 vendor).
- [ ] [Logistics (v2)] **Invoice dedup residual edge** — same-month invoice under a different/blank `invoice_number`
  is not flagged (relies on stable parsed invoice numbers); revisit if parser numbering proves
  unstable. **inv-dup-01:** the anticipated instability was found and fixed — the header regex captured
  only the first token, so every Seal Express invoice (`Invoice #SE 5046`) keyed as `SE`. The
  different-/blank-number edge above still stands.
- [ ] [Logistics (v2)] **Invoice lines: explicit manual-resolution flag** — inv-dup-02's Replace carry-forward
  infers "manual" from "matched before, unmatched now". A `resolved_manually` column set by `resolve-line`
  would make it exact and let the UI badge hand-fixed lines. Needs a migration — deferred.
- [ ] [Logistics (v2)] **Invoice export: PDF export option / branded print header** — deferred. PXXX-k shipped
  browser print (`window.print()`) + XLSX export for both the per-invoice/per-month view and an
  annual rollup; a true PDF export and a branded (logo/letterhead) print header were named in the
  prompt as future-nice but out of this pass's scope.
- [ ] [Logistics (v2)] **Unit 2 follow-up — Generate BOL modal dropped "Include packing slip"/"Include Loading Diagram".** Neither had a v2 endpoint in unit 2's scope (packing-slip bytes live in the Job Board; the Loading Diagram comes from Load Builder, unit 3). Revisit once those units exist, if Steve wants parity restored.
- [ ] [Logistics (v2)] **Unit 2 follow-up — no v2 `bol-customers` address-book search.** Legacy's Generate BOL flow has a customer search panel (`GET /api/bol-customers`) that autofills ship-to fields and sets `customer_id`; v2's `BolGenerateModal` has no equivalent endpoint yet, so `customer_id` is always sent `null`. Build `/v2/api/bol-customers` (read-only) and wire the search panel back in if Steve wants this restored.
- [ ] [Logistics (v2)] **`lb-ui-04` follow-up — the fenced GET-sweep could instead filter expired rows in the `SELECT` (`WHERE expires_at >= ?`) rather than gating the `DELETE` on the write flag.** Same zero-divergence outcome (v2 never shows expired rows) at zero write risk, since it never touches the fence question at all. Not made — the gated-`DELETE` approach was already reviewed and is correct as shipped — but worth considering if Steve would rather v2 never show stale rows even pre-Phase-3.
- [ ] [Logistics (v2)] **`lb-ui-08` follow-up — the empty-diagram-area "remaining floor" region has no visual fill/label inside the diagram itself.** Legacy's SVG shades the unused-length region and centers a "N remaining" label inside it; this prompt's PDF only captions the same fact below the diagram (`"636"L × 98"W — 10' 8" remaining"`), a deliberate simplification to keep the diagram box's layout math simple. Revisit if Steve wants closer visual parity.
- [ ] [Logistics (v2)] **`lb-ui-09` follow-up — a load-builder-sourced BOL's trailers all start with IDENTICAL ship-to/carrier/contact/PO/date prefill**, with no per-trailer override UI beyond hand-editing each page. This matches the existing dock-assignment path's own behavior exactly (not a regression introduced by this prompt — that path has always prefilled every trailer identically too), but is worth naming as a shared limitation if Steve wants a "carry from trailer 1, override trailer 2+" UI later.
- [ ] [Logistics (v2)] **`lb-ui-09` follow-up — checking "Include Loading Diagram" on multiple trailers opens one `window.open` per trailer across a loop with an `await` between each**, which can lose the click's original user-gesture context after the first round-trip; browsers are more likely to pop-up-block tab 2+ than the single-tab case `LoadingDiagramPrintButton.tsx` already handles cleanly. The existing `!opened` form-error message covers it per-trailer (tells the planner to allow pop-ups) but doesn't prevent the block. Worth a batched/sequential-with-confirmation UI later if this proves annoying in Phase 2 testing.
- [ ] [Logistics (v2)] **P392 follow-up — emit `loading_assignment` entity_type from `public.js`'s in_transit/delivered
  dispatch instead of `shipment`.** Would let future shipment-status notifications skip the
  `/api/shipments?id=` → `job_id` → assignment resolve hop entirely. Existing ~850 historical
  `shipment`-typed notification rows still need the resolve path either way, so this is a nicety,
  not a requirement. Also consider routing shipment notifications to a dedicated shipment-tracking
  dashboard instead of the Loading Dashboard, if that becomes the more natural landing page.
- [ ] [Logistics (v2)] Customer database (full CRUD) — icebox: revisit once all orders are entered here first, or it becomes a necessity
- [ ] [Logistics (v2)] Consider separate dashboards for staff vs. management (TV display)
- [ ] [Logistics (v2)] Load builder DISSOLVE: optional per-piece (sub-line) granularity within a move-group — current P378 checkbox toggles a whole skuCode|height|dest group at once.
- [ ] [Logistics (v2)] **P253 follow-up — per-load `shipments` rows.** The job-level `shipments` in_transit/delivered flip is gated on *all* non-archived `loading_assignments` for a job reaching that stage. If a multi-load job with staggered trailer departures/arrivals (days apart) proves the coarse job-level gating is confusing on the logistics dashboard (e.g. "delivered" not showing until the last of several trailers arrives), consider splitting `shipments` to one row per load — larger schema change, needs its own scoped prompt.
- [ ] [Job Board] Optional: map `/api/holey-chunks/preview` → a permission key in `API_PERMISSION_MAP`
  instead of relying on its QC Cleanup-11 entry in `UNMAPPED_API_MUTATION_ALLOWLIST`
  (`lib/core.js`). No longer an accidental fail-open (the route is now explicitly allowlisted
  with a documented reason and unmapped mutations are denied by default elsewhere), just still
  not tied to a module permission — tidy later if desired.
- [ ] [Job Board] Optional: `/api/notifications` (PUT .../read), `/api/push/subscribe`, and
  `/api/push/unsubscribe` are self-scoped-to-caller mutations with no `API_PERMISSION_MAP`
  entry — QC Cleanup-11 added them to `UNMAPPED_API_MUTATION_ALLOWLIST` in `lib/core.js` rather
  than a module permission key, since none of the existing module keys (jobs/logistics/qc/etc.)
  fit a cross-module personal-notification feature. Revisit only if a dedicated "notifications"
  module permission is ever wanted; today any authenticated user can use these three, which
  matches current UI behavior (notification bell + push opt-in are shown to everyone).
- [ ] [Job Board] Optional: surface the 51" chunk-height selection at order entry (nester already
  parameterized).
- [ ] [Admin / Platform] (Optional, not required for correctness) Refactor the 29 v2 inline `.replace("T"," ").slice(0,19)` timestamp inserts (across 29 route files, re-counted 2026-09-04) to a shared `nowSqlite()`-equivalent helper in a v2 lib, for mechanism consistency with the legacy side (QC Cleanup-5 left these as-is per the prompt's explicit optionality — they already emit the correct space format, so this is DRY/consistency only, not a bug fix).
- [ ] [Infra / CI-CD] Optional: evaluate Cloudflare Workers Builds as the native alternative to this Action.
- [ ] [Manufacturing / Cutting (React pilot)] Hard enforcement on the Work Queue (P259) — block clock-in on lower-priority jobs while higher-priority ones sit incomplete. Deferred by decision; P259 is guide-only (every job stays clickable).
