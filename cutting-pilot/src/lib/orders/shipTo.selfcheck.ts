// src/lib/orders/shipTo.selfcheck.ts — ord-dash-03
// Self-check for autoAcceptCorrection (scope decision 6; USPS-abbreviation widening ord-dash-05) and
// hasFullShipTo. No network.
// Run with: npx tsx --tsconfig tsconfig.json src/lib/orders/shipTo.selfcheck.ts  (from cutting-pilot/).
import { autoAcceptCorrection, hasFullShipTo, type AddressLike } from "./shipTo";
import type { OrderPayload } from "./orderPayload";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function expect(name: string, actual: boolean, want: boolean) {
  results.push({ name, pass: actual === want, detail: `got ${actual}, expected ${want}` });
}

const ORIG: AddressLike = { street: "123 Main St", street2: "", city: "Longwood", state: "FL", zip: "32707" };
const std = (p: Partial<AddressLike>): AddressLike => ({ ...ORIG, ...p });

// Yes — case / whitespace / ZIP+4 only.
expect("identical", autoAcceptCorrection(ORIG, std({})), true);
expect("case only", autoAcceptCorrection(ORIG, std({ street: "123 MAIN ST", city: "LONGWOOD", state: "fl" })), true);
expect("whitespace only", autoAcceptCorrection(ORIG, std({ street: "  123   Main  St ", city: "Longwood " })), true);
expect("ZIP+4 only (zip = 32707-1234)", autoAcceptCorrection(ORIG, std({ zip: "32707-1234" })), true);
expect("ZIP+4 only (Lob shape: zip + zip4)", autoAcceptCorrection(ORIG, std({ zip: "32707", zip4: "1234" })), true);
expect("case + ZIP+4", autoAcceptCorrection(ORIG, std({ street: "123 MAIN ST", city: "LONGWOOD", zip: "32707", zip4: "1234" })), true);
expect("slip already had the same +4", autoAcceptCorrection(std({ zip: "32707-1234" }), std({ zip: "32707", zip4: "1234" })), true);

// No — anything else.
expect("street-number change", autoAcceptCorrection(ORIG, std({ street: "125 Main St" })), false);
expect("city change", autoAcceptCorrection(ORIG, std({ city: "Altamonte Springs" })), false);
expect("state change", autoAcceptCorrection(ORIG, std({ state: "GA" })), false);
expect("ZIP5 change", autoAcceptCorrection(ORIG, std({ zip: "32708" })), false);
expect("ZIP5 change + 4", autoAcceptCorrection(ORIG, std({ zip: "32708", zip4: "1234" })), false);
expect("different +4 than the slip's", autoAcceptCorrection(std({ zip: "32707-1111" }), std({ zip: "32707", zip4: "1234" })), false);

// ord-dash-05 FLIPPED (false → true): USPS abbreviations / punctuation / a suite moving to street2.
expect('FLIPPED: suffix "St" → "Street" (both map to ST)', autoAcceptCorrection(ORIG, std({ street: "123 Main Street" })), true);
expect("FLIPPED: punctuation (St → St.)", autoAcceptCorrection(ORIG, std({ street: "123 Main St." })), true);
expect("FLIPPED: suite split out to street2", autoAcceptCorrection(std({ street: "123 Main St Ste 4" }), std({ street: "123 MAIN ST", street2: "STE 4" })), true);

// ord-dash-05 new cases — yes.
const SLIP = (street: string, p: Partial<AddressLike> = {}): AddressLike => ({ street, street2: "", city: "Longwood", state: "FL", zip: "32707", ...p });
expect("Drive → DR (INV 4404 shape)", autoAcceptCorrection(SLIP("255 Borman Drive"), SLIP("255 BORMAN DR")), true);
expect("123 North Main Street → 123 N MAIN ST", autoAcceptCorrection(SLIP("123 North Main Street"), SLIP("123 N MAIN ST")), true);
expect("Suite 200 in street → STE 200 in street2", autoAcceptCorrection(SLIP("500 Oak Avenue Suite 200"), SLIP("500 OAK AVE", { street2: "STE 200" })), true);
expect("Bldg. 4 → BLDG 4", autoAcceptCorrection(SLIP("10 Industrial Pkwy Bldg. 4"), SLIP("10 INDUSTRIAL PKWY BLDG 4")), true);
expect("Highway → HWY + ZIP gains +4", autoAcceptCorrection(SLIP("4000 State Highway 46"), SLIP("4000 STATE HWY 46", { zip: "32707", zip4: "5521" })), true);

// ord-dash-05 new cases — no.
expect("number change with abbreviation", autoAcceptCorrection(SLIP("255 Borman Drive"), SLIP("257 BORMAN DR")), false);
expect("street name change with abbreviation", autoAcceptCorrection(SLIP("255 Borman Drive"), SLIP("255 BOWMAN DR")), false);
expect("#4 → STE 4", autoAcceptCorrection(SLIP("123 Main St #4"), SLIP("123 MAIN ST", { street2: "STE 4" })), false);
expect("added unit", autoAcceptCorrection(SLIP("123 Main Street"), SLIP("123 MAIN ST", { street2: "STE 4" })), false);
expect("abbreviation + ZIP5 change", autoAcceptCorrection(SLIP("255 Borman Drive"), SLIP("255 BORMAN DR", { zip: "32708" })), false);
expect("abbreviation + city change", autoAcceptCorrection(SLIP("255 Borman Drive"), SLIP("255 BORMAN DR", { city: "Sanford" })), false);
expect("# 4 vs #4 (same marker) still equal", autoAcceptCorrection(SLIP("123 Main St # 4"), SLIP("123 MAIN ST #4")), true);
expect("substring never mapped (Drivewood stays)", autoAcceptCorrection(SLIP("9 Drivewood Ln"), SLIP("9 DRWOOD LN")), false);

// hasFullShipTo
const p = (s: Partial<OrderPayload>) => ({ ship_to_street: "1 A", ship_to_city: "B", ship_to_state: "FL", ship_to_zip: "32707", ...s }) as OrderPayload;
expect("full ship-to", hasFullShipTo(p({})), true);
expect("no street", hasFullShipTo(p({ ship_to_street: "" })), false);
expect("no zip", hasFullShipTo(p({ ship_to_zip: "" })), false);

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  — ${r.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
