// src/lib/logistics/driverTrack.selfcheck.ts — trk-01
// Self-check for driverTrack.ts's pure rules: stage resolution, the P170 match choice, the issue predicate, the
// delivery payload validator, maps URLs, zones and the signed-copy window. No DB, no network.
// Run with: npx tsx src/lib/logistics/driverTrack.selfcheck.ts   (from cutting-pilot/). Exits 1 on any failure.
import {
  DELIVERY_ISSUE_SQL, MAX_B64, assignmentMatch, isCustomerPickupMethod, isDeliveryIssue, issueWords, mapsUrls,
  damagePhotoKey, damagePhotoUrls, deliveryOutcomeLabel, isOpenDeliveryIssue, openDeliveryIssueSql,
  oneLineAddress, resolveStage, signedCopyUntil, tokenLooksValid, validateDeliveryPayload, zonesFromOverrides,
} from "./driverTrack";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `got ${a}, expected ${e}`);
}

// ---------------------------------------------------------------- token
eq("token: 8 chars ok", tokenLooksValid("abcdefgh"), true);
eq("token: 7 chars rejected", tokenLooksValid("abcdefg"), false);
eq("token: empty rejected", tokenLooksValid(""), false);

// ---------------------------------------------------------------- stage (legacy lookup rules)
eq("stage: assignment delivered", resolveStage("delivered", "in_transit"), "delivered");
eq("stage: assignment in_transit", resolveStage("in_transit", null), "in_transit");
eq("stage: assignment loaded → issued (shipment ignored)", resolveStage("loaded", "delivered"), "issued");
eq("stage: no assignment → shipment in_transit", resolveStage(null, "in_transit"), "in_transit");
eq("stage: no assignment → shipment delivered", resolveStage(undefined, "delivered"), "delivered");
eq("stage: nothing → issued", resolveStage(null, null), "issued");

// ---------------------------------------------------------------- P170 match
eq("P170: load_number → exact load", assignmentMatch(2), { where: "job_id = ? AND load_number = ? AND loading_status != 'archived'", byLoad: true });
eq("P170: load 0 is still a load number", assignmentMatch(0).byLoad, true);
eq("P170: null → job's non-archived assignment", assignmentMatch(null), { where: "job_id = ? AND loading_status != 'archived'", byLoad: false });

// ---------------------------------------------------------------- customer pickup
eq("pickup: 'Customer Pickup'", isCustomerPickupMethod("Customer Pickup"), true);
eq("pickup: 'customer pickup'", isCustomerPickupMethod("customer pickup"), true);
eq("pickup: other", isCustomerPickupMethod("Customer Pickup (CPU)"), false);
eq("pickup: null", isCustomerPickupMethod(null), false);

// ---------------------------------------------------------------- issue predicate
eq("issue: yes, no damage → clean", isDeliveryIssue({ accepted: "yes", damages: false }), false);
eq("issue: yes + damage(1)", isDeliveryIssue({ accepted: "yes", damages: 1 }), true);
eq("issue: partial", isDeliveryIssue({ accepted: "partial", damages: 0 }), true);
eq("issue: refused", isDeliveryIssue({ accepted: "no", damages: false }), true);
eq("issue SQL", DELIVERY_ISSUE_SQL, "(accepted <> 'yes' OR damages = 1)");
eq("words: refused", issueWords({ accepted: "no", damages: false }), ["refused"]);
eq("words: partial + damaged", issueWords({ accepted: "partial", damages: true }), ["partial", "damaged"]);
eq("words: clean", issueWords({ accepted: "yes", damages: 0 }), []);

// ---------------------------------------------------------------- trk-03 open issue (the one predicate)
eq("open SQL", openDeliveryIssueSql(), "(accepted <> 'yes' OR damages = 1) AND ack_at IS NULL");
eq("open SQL aliased", openDeliveryIssueSql("dr."), "(dr.accepted <> 'yes' OR dr.damages = 1) AND dr.ack_at IS NULL");
eq("open: partial, not acked", isOpenDeliveryIssue({ accepted: "partial", damages: 0, ack_at: null }), true);
eq("open: damaged, acked → closed", isOpenDeliveryIssue({ accepted: "yes", damages: 1, ack_at: "2026-12-14T10:00:00Z" }), false);
eq("open: clean → never open", isOpenDeliveryIssue({ accepted: "yes", damages: 0, ack_at: null }), false);
eq("outcome: clean", deliveryOutcomeLabel({ accepted: "yes", damages: 0 }), "Accepted");
eq("outcome: partial + damaged", deliveryOutcomeLabel({ accepted: "partial", damages: true }), "Partial · Damaged");
eq("outcome: refused", deliveryOutcomeLabel({ accepted: "no", damages: false }), "Refused");
eq("photo urls", damagePhotoUrls("r1", JSON.stringify(["k1", "k2"])), ["/v2/api/delivery-reports/r1/photo/1", "/v2/api/delivery-reports/r1/photo/2"]);
eq("photo urls: none", damagePhotoUrls("r1", null), []);
eq("photo key n=2", damagePhotoKey(JSON.stringify(["k1", "k2"]), 2), "k2");
eq("photo key out of range", damagePhotoKey(JSON.stringify(["k1"]), 2), null);
eq("photo key n=0", damagePhotoKey(JSON.stringify(["k1"]), 0), null);
eq("photo key bad JSON", damagePhotoKey("{", 1), null);

// ---------------------------------------------------------------- maps
const addr = { street: "12 Main St", street2: "", city: "Lakeland", state: "FL", zip: "33801" };
eq("one-line address drops blanks", oneLineAddress(addr), "12 Main St, Lakeland, FL 33801");
eq("one-line address with street2", oneLineAddress({ ...addr, street2: "Dock 4" }), "12 Main St, Dock 4, Lakeland, FL 33801");
eq("one-line address no zip", oneLineAddress({ ...addr, zip: "" }), "12 Main St, Lakeland, FL");
eq("maps urls", mapsUrls(addr), {
  apple: "https://maps.apple.com/?daddr=12%20Main%20St%2C%20Lakeland%2C%20FL%2033801",
  google: "https://www.google.com/maps/dir/?api=1&destination=12%20Main%20St%2C%20Lakeland%2C%20FL%2033801",
});

// ---------------------------------------------------------------- zones
const ov = { zoneColumns: { zoneData: [
  { label: "Zone B", offloadSeq: 2, pieces: 10 },
  { label: "Zone A", offloadSeq: 1, pieces: 24 },
  { label: "Zone C", offloadSeq: 3, skuBreakdown: { x: { pieces: 3 }, y: { pieces: 4 } } },
] } };
eq("zones: sorted by offloadSeq, pieces from breakdown", zonesFromOverrides(ov, true),
  [{ label: "Zone A", pieces: 24 }, { label: "Zone B", pieces: 10 }, { label: "Zone C", pieces: 7 }]);
eq("zones: JSON string ok", zonesFromOverrides(JSON.stringify(ov), true)?.length, 3);
eq("zones: offloadSeq 0 sorts first", zonesFromOverrides({ zoneColumns: { zoneData: [{ label: "B", offloadSeq: 1, pieces: 1 }, { label: "A", offloadSeq: 0, pieces: 1 }] } }, true)?.[0].label, "A");
eq("zones: not zoned → null", zonesFromOverrides(ov, false), null);
eq("zones: no snapshot → null", zonesFromOverrides({ deliveryTime: "x" }, true), null);
eq("zones: bad JSON → null", zonesFromOverrides("{", true), null);

// ---------------------------------------------------------------- signed copy window
eq("signed until: ISO +24h", signedCopyUntil("2026-12-14T15:00:00.000Z", true), "2026-12-15T15:00:00.000Z");
eq("signed until: SQLite UTC text", signedCopyUntil("2026-12-14 15:00:00", true), "2026-12-15T15:00:00.000Z");
eq("signed until: no PDF → null", signedCopyUntil("2026-12-14T15:00:00.000Z", false), null);
eq("signed until: no time → null", signedCopyUntil(null, true), null);

// ---------------------------------------------------------------- payload validator
const b64 = "A".repeat(200);
const base = { accepted: "yes", damages: false, signed_photo_base64: b64, signed_pdf_base64: b64 };
const v = (o: Record<string, unknown>) => validateDeliveryPayload(o);
check("valid minimal", v(base).ok === true);
eq("bad accepted → 400", v({ ...base, accepted: "maybe" }), { ok: false, status: 400, error: "accepted must be yes|no|partial" });
eq("missing photo → 400", (v({ ...base, signed_photo_base64: "" }) as { status: number }).status, 400);
eq("missing pdf → 400", (v({ ...base, signed_pdf_base64: undefined }) as { status: number }).status, 400);
eq("photo over cap → 413", (v({ ...base, signed_photo_base64: "A".repeat(MAX_B64 + 1) }) as { status: number }).status, 413);
eq("pdf over cap → 413", (v({ ...base, signed_pdf_base64: "A".repeat(MAX_B64 + 1) }) as { status: number }).status, 413);
eq("damage photos on clean delivery → 400", (v({ ...base, damage_photos_base64: [b64] }) as { status: number }).status, 400);
check("damage photos with damages ok", v({ ...base, damages: true, damage_photos_base64: [b64, b64] }).ok === true);
check("damage photos on partial ok", v({ ...base, accepted: "partial", damage_photos_base64: [b64] }).ok === true);
eq("5 damage photos → 400", (v({ ...base, damages: true, damage_photos_base64: [b64, b64, b64, b64, b64] }) as { status: number }).status, 400);
eq("damage photo over cap → 413", (v({ ...base, damages: true, damage_photos_base64: ["A".repeat(MAX_B64 + 1)] }) as { status: number }).status, 413);
const ok = v({ ...base, damages: false, damage_notes: "x", additional_info: "gate 3" });
eq("notes dropped when no damage; info kept", ok.ok ? [ok.value.damage_notes, ok.value.additional_info] : null, [null, "gate 3"]);
const ok2 = v({ ...base, damages: true, damage_notes: "corner crushed" });
eq("notes kept with damage", ok2.ok ? ok2.value.damage_notes : null, "corner crushed");
eq("damages must be boolean true", (() => { const r = v({ ...base, damages: "yes" }); return r.ok ? r.value.damages : null; })(), false);

const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`driverTrack selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
