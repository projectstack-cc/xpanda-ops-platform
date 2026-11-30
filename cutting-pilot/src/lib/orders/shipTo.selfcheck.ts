// src/lib/orders/shipTo.selfcheck.ts — ord-dash-03
// Self-check for autoAcceptCorrection (scope decision 6) and hasFullShipTo. No network.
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
expect('suffix change "St" → "Street"', autoAcceptCorrection(ORIG, std({ street: "123 Main Street" })), false);
expect("punctuation (St → St.)", autoAcceptCorrection(ORIG, std({ street: "123 Main St." })), false);
expect("city change", autoAcceptCorrection(ORIG, std({ city: "Altamonte Springs" })), false);
expect("state change", autoAcceptCorrection(ORIG, std({ state: "GA" })), false);
expect("ZIP5 change", autoAcceptCorrection(ORIG, std({ zip: "32708" })), false);
expect("ZIP5 change + 4", autoAcceptCorrection(ORIG, std({ zip: "32708", zip4: "1234" })), false);
expect("different +4 than the slip's", autoAcceptCorrection(std({ zip: "32707-1111" }), std({ zip: "32707", zip4: "1234" })), false);
expect("suite split out to street2", autoAcceptCorrection(std({ street: "123 Main St Ste 4" }), std({ street: "123 MAIN ST", street2: "STE 4" })), false);

// hasFullShipTo
const p = (s: Partial<OrderPayload>) => ({ ship_to_street: "1 A", ship_to_city: "B", ship_to_state: "FL", ship_to_zip: "32707", ...s }) as OrderPayload;
expect("full ship-to", hasFullShipTo(p({})), true);
expect("no street", hasFullShipTo(p({ ship_to_street: "" })), false);
expect("no zip", hasFullShipTo(p({ ship_to_zip: "" })), false);

const failed = results.filter((r) => !r.pass);
for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.pass ? "" : `  — ${r.detail}`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
