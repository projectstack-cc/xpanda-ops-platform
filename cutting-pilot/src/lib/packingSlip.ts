// src/lib/packingSlip.ts
// Client-side parser for XPanda Foam packing slip PDFs (generated from QuickBooks).
// Ported as-is (behavioral parity) from jobs/packing-slip-parser.js — same y-coordinate/x-gap
// layout-reconstruction heuristics, same field-extraction regexes. This is NOT the
// anchor-relative rewrite (a separate future prompt) — do not "improve" the heuristics here.
//
// Uses the npm `pdfjs-dist` package (pinned to 4.4.168, the exact version the legacy CDN
// import loads) instead of a CDN <script>/dynamic import, so the build can bundle the library
// itself. The WORKER file is deliberately NOT routed through webpack's `new URL(...,
// import.meta.url)` asset-module trick — Next's Terser pass tries to minify the emitted `.mjs`
// as a non-module script and fails on its `import`/`export` statements. Instead, the postbuild
// `scripts/copy-pdf-worker.mjs` copies pdf.worker.min.mjs straight from node_modules into
// `.open-next/assets/v2/pdf.worker.min.mjs` (bypassing the JS pipeline entirely), and
// `workerSrc` below points at the literal `/v2/pdf.worker.min.mjs` URL — matching the physical
// path the Cloudflare Workers asset binding will actually serve, same "asset PATH must match
// the asset URL" discipline as the `_next` relocation (see next-platform-agent's P205 lesson).
//
// Field mapping onto the P339 OrderPayload/OrderLineItem shape is ported from jobs/index.html's
// prefillForm(): `customer` and `ship_to_*` come from the parsed SHIP TO block (not BILL TO —
// legacy deliberately uses ship-to as the customer name), ship_date converts MM/DD/YYYY →
// YYYY-MM-DD for the <input type="date">. Part-number matching against the parts library
// (matchLineItemToPart/getPartsLibrary in jobs/index.html) is legacy job-board-specific and is
// NOT ported here — out of P340's scope; line items come through with a blank part_number for
// manual entry, same as an unmatched row would in the legacy flow.

import type { OrderLineItem } from "@/components/orders/OrderEntryForm";

interface RawItem {
  text: string;
  x: number;
  y: number;
  width: number;
  page: number;
}

interface LineGroup {
  y: number;
  items: RawItem[];
}

interface ReconstructedLine {
  y: number;
  items: RawItem[];
  text: string;
}

interface ParsedAddress {
  company: string;
  attention?: string;
  street: string;
  city: string;
  state: string;
  zip: string;
}

interface ParsedLineItem {
  category: string;
  description: string;
  label: string;
  dimensions: string;
  quantity: number;
  qty_unit: "bdft" | "pcs";
  thickness?: number;
  _isNotes?: boolean;
  _bareNotes?: boolean; // slip-parse-08: qty-less `notes` row
  _zoneLines?: string[]; // slip-parse-08: category + continuation lines, for zone-marker detection
  _descLines?: string[];
  _descOpen?: boolean;
  facer_missing?: boolean;
  // slip-parse-05: offload-zone + density-conflict parity with legacy (lbz-parse-01).
  _rawText?: string;
  _zoneKey?: string;
  offload_seq?: number | null;
  zone_label?: string;
  zone_bdft?: number | null;
  density_conflict?: { category_density: number; description_density: number };
}

export type OffloadWarning =
  | { type: "checksum_mismatch"; zone_label: string | null; expected_bdft: number; computed_bdft: number }
  | { type: "missing_ordinal"; zone_label: string };

interface ParsedDoc {
  invoice_number: string;
  date: string;
  bill_to: ParsedAddress;
  ship_to: ParsedAddress;
  ship_date: string;
  ship_via: string;
  contact_name: string;
  contact_phone: string;
  po_number: string;
  line_items: ParsedLineItem[];
  offload_zones_enabled: 0 | 1;
  offload_warnings: OffloadWarning[];
  /** ord-dash-03: v2-only — slipHasZoneOrdinal() on the parsed rows (not in the legacy parser). */
  zone_ordinal_seen?: boolean;
}

export interface PackingSlipPrefill {
  customer?: string;
  po_number?: string;
  invoice_number?: string;
  ship_to_company?: string;
  ship_to_attention?: string;
  ship_to_street?: string;
  ship_to_city?: string;
  ship_to_state?: string;
  ship_to_zip?: string;
  ship_date?: string;
  contact_name?: string;
  contact_phone?: string;
  line_items?: OrderLineItem[];
  offload_zones_enabled?: boolean;
  offload_warnings?: OffloadWarning[];
  /** ord-dash-03: some row carries an OFFLOAD / DELIVER zone ordinal (slip-parse-10's rule; label
   *  wording alone never counts). Batch flags "Possible missed zones" when this is true but
   *  offload_zones_enabled is false. v2-only; the parity harness ignores it. */
  zone_ordinal_seen?: boolean;
}

export type ParsePackingSlipResult =
  | { success: true; data: PackingSlipPrefill; filename: string }
  | { success: false; error: string };

// ─── pdf.js loading ──────────────────────────────────────────────────────

let _pdfjs: typeof import("pdfjs-dist") | null = null;

async function loadPdfJs() {
  if (_pdfjs) return _pdfjs;
  const mod = await import("pdfjs-dist");
  // basePath ("/v2") applies automatically to page/API routing but NOT to this literal string —
  // it must match the physical file scripts/copy-pdf-worker.mjs places post-build.
  mod.GlobalWorkerOptions.workerSrc = "/v2/pdf.worker.min.mjs";
  _pdfjs = mod;
  return _pdfjs;
}

// ─── Text layout reconstruction ──────────────────────────────────────────

function groupByY(items: RawItem[], tol: number): LineGroup[] {
  const groups: LineGroup[] = [];
  for (const item of items) {
    let matched = false;
    for (const g of groups) {
      if (Math.abs(g.y - item.y) <= tol) {
        g.items.push(item);
        matched = true;
        break;
      }
    }
    if (!matched) groups.push({ y: item.y, items: [item] });
  }
  return groups;
}

function reconstructLine(sortedItems: RawItem[]): string {
  if (!sortedItems.length) return "";
  let result = sortedItems[0].text;
  let prevRight = sortedItems[0].x + (sortedItems[0].width || sortedItems[0].text.length * 5.5);
  for (let i = 1; i < sortedItems.length; i++) {
    const gap = sortedItems[i].x - prevRight;
    const spaces = gap > 5 ? Math.max(2, Math.min(40, Math.round(gap / 5))) : 1;
    result += " ".repeat(spaces) + sortedItems[i].text;
    prevRight = sortedItems[i].x + (sortedItems[i].width || sortedItems[i].text.length * 5.5);
  }
  return result;
}

// ─── Address block parsers ────────────────────────────────────────────────

function parseCityStateLine(text: string, obj: ParsedAddress) {
  const m = text.match(/^(.+?),?\s+([A-Z]{2})\s*$/);
  if (m) {
    obj.city = m[1].trim();
    obj.state = m[2];
  } else {
    obj.city = text.trim();
  }
}

function parseBillTo(rows: string[]): ParsedAddress {
  const bt: ParsedAddress = { company: "", street: "", city: "", state: "", zip: "" };
  const r = rows.filter((t) => t && !/^BILL\s+TO$/i.test(t.trim()));
  let i = 0;
  if (i < r.length) bt.company = r[i++].trim();
  if (i < r.length) bt.street = r[i++].trim();
  if (i < r.length) parseCityStateLine(r[i++], bt);
  if (i < r.length && /^\d{5}(-\d{4})?$/.test(r[i].trim())) bt.zip = r[i].trim();
  return bt;
}

function parseShipTo(rows: string[]): ParsedAddress {
  const st: ParsedAddress = { company: "", attention: "", street: "", city: "", state: "", zip: "" };
  const r = rows.filter((t) => t && !/^SHIP\s+TO$/i.test(t.trim()));
  if (!r.length) return st;

  let cityStateIdx = -1;
  let zipIdx = -1;

  for (let i = r.length - 1; i >= 0; i--) {
    const line = r[i].trim();
    if (/^\d{5}(-\d{4})?$/.test(line)) {
      zipIdx = i;
      st.zip = line;
      continue;
    }
    const csz = line.match(/^(.+?),?\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    if (csz) {
      cityStateIdx = i;
      st.city = csz[1].trim();
      st.state = csz[2];
      st.zip = csz[3];
      break;
    }
    const cs = line.match(/^(.+?),?\s+([A-Z]{2})$/);
    if (cs && cs[1].length > 1) {
      cityStateIdx = i;
      st.city = cs[1].trim();
      st.state = cs[2];
      break;
    }
  }

  const endIdx = cityStateIdx >= 0 ? cityStateIdx : zipIdx >= 0 ? zipIdx : r.length;
  let streetIdx = -1;

  for (let i = endIdx - 1; i >= 0; i--) {
    const line = r[i].trim();
    if (
      /^\d+\s/.test(line) ||
      /\b(St|Rd|Ave|Blvd|Dr|Ln|Lane|Ct|Way|Pkwy|Terrace|Circle|Place|Highway|Hwy)\b/i.test(line)
    ) {
      streetIdx = i;
      st.street = line;
      break;
    }
  }

  let attnIdx = -1;
  for (let i = 0; i < endIdx; i++) {
    if (/^Attn:/i.test(r[i].trim())) {
      attnIdx = i;
      let attnText = r[i].replace(/^Attn:\s*/i, "").trim();
      if (i + 1 < endIdx && i + 1 !== streetIdx && /^[&a-zA-Z]/.test(r[i + 1].trim()) && !/^\d/.test(r[i + 1].trim())) {
        attnText += " " + r[i + 1].trim();
        attnIdx = i + 1;
      }
      st.attention = attnText;
      break;
    }
  }
  void attnIdx;

  let compEndIdx = endIdx;
  const firstAttnIdx = r.findIndex((l) => /^Attn:/i.test(l.trim()));
  if (firstAttnIdx >= 0) compEndIdx = Math.min(compEndIdx, firstAttnIdx);
  if (streetIdx >= 0) compEndIdx = Math.min(compEndIdx, streetIdx);

  const companyLines = r.slice(0, Math.max(1, compEndIdx)).map((l) => l.trim());
  st.company = companyLines.join(" ").trim();

  if (!st.zip && cityStateIdx < 0) {
    const lastLine = r[r.length - 1].trim();
    const zipMatch = lastLine.match(/(\d{5}(-\d{4})?)$/);
    if (zipMatch) st.zip = zipMatch[1];
  }

  return st;
}

// ─── Line item parsing ────────────────────────────────────────────────────

// slip-parse-06: parity port of legacy withTaperLead() (jobs/packing-slip-parser.js). Tapered lines
// print thickness as a range (`2.5” - 4” x 39” x 80”`); the 3-term dimension match drops the thin
// end. For tapered items only, emit the platform taper convention `2.5>4” x 39” x 80”`.
const TAPER_LEAD_RE = /(\d+(?:\.\d+)?(?:(?:-|\s+)\d+\/\d+)?)(?:\s*["\u201C\u201D]\s*|\s+)[-\u2013\u2014>]\s*$/;

// slip-parse-07: QuickBooks lines are hand-typed, sometimes `2 1/4` instead of `2-1/4`. The dims match
// accepts a space-separated fraction on every term; this rewrites `<whole> <num>/<den>` to the platform's
// hyphen form `<whole>-<num>/<den>`, leaving the rest byte-for-byte. Never store the spaced form: every
// downstream dims parser strips whitespace, so `2 1/4` would read as `21/4` = 5.25".
function normalizeSpacedFractions(text: string): string {
  return text.replace(/(\d)\s+(\d+\/\d+)/g, "$1-$2");
}

function withTaperLead(lineText: string, dimMatch: RegExpMatchArray, item: ParsedLineItem): string {
  const dims = normalizeSpacedFractions(dimMatch[0].trim());
  const ctx = [item.category, ...(item._descLines || []), lineText].join(" ");
  if (!/taper/i.test(ctx)) return dims;
  const lead = lineText.slice(0, dimMatch.index ?? 0).match(TAPER_LEAD_RE);
  return lead ? `${normalizeSpacedFractions(lead[1])}>${dims}` : dims;
}

function isItemHeader(sortedItems: RawItem[]): boolean {
  if (sortedItems.length < 2) return false;
  const last = sortedItems[sortedItems.length - 1];
  const qtyText = last.text.trim().replace(/,/g, "");
  if (!/^\d+$/.test(qtyText)) return false;
  const prev = sortedItems[sortedItems.length - 2];
  const gap = last.x - (prev.x + (prev.width || prev.text.length * 5.5));
  return gap > 50;
}

// Extract a Holey Board thickness (the trailing inch value) from an item's text.
function extractThickness(text: string): number | null {
  if (!text) return null;
  const stripped = String(text).replace(/\([^)]*\)/g, " ");
  const re = /(\d+(?:\.\d+)?)\s*["“”″]/g;
  const matches: RegExpExecArray[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(stripped)) !== null) matches.push(match);
  if (!matches.length) return null;
  const t = parseFloat(matches[matches.length - 1][1]);
  return isNaN(t) ? null : t;
}

// ─── Page-break reassembly ────────────────────────────────────────────────
// slip-parse-09: verbatim port of legacy reassemblePageBreaks() (jobs/packing-slip-parser.js,
// lbz-parse-01). A piece row's description and its trailing QTY can land on opposite sides of a
// PDF page break; pdf.js then returns the QTY as a lone one-item row holding a bare 1-4 digit
// integer. Splice it back onto the description row as its trailing QTY item so isItemHeader()
// sees one logical line. Only merges when the description row carries a thickness token, so a
// stray page-number row after ordinary prose is never turned into a fake line item.
// Keep in sync with the legacy function.
function reassemblePageBreaks(rows: LineGroup[]): LineGroup[] {
  const out: LineGroup[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sorted = [...row.items].sort((a, b) => a.x - b.x);
    const text = reconstructLine(sorted).trim();

    if (text && extractThickness(text) != null && !isItemHeader(sorted) && i + 1 < rows.length) {
      const nextSorted = [...rows[i + 1].items].sort((a, b) => a.x - b.x);
      const nextText = reconstructLine(nextSorted).trim().replace(/,/g, "");
      const isBareQty = nextSorted.length === 1 && /^\d{1,4}$/.test(nextText);

      if (isBareQty) {
        const last = sorted[sorted.length - 1];
        const lastRight = last.x + (last.width || last.text.length * 5.5);
        out.push({
          y: row.y,
          items: [...row.items, { ...nextSorted[0], x: lastRight + 60 }],
        });
        i++; // consume the bare-qty row — merged into this row
        continue;
      }
    }

    out.push(row);
  }
  return out;
}

function parseLineItems(groups: LineGroup[], descriptionY: number): ParsedLineItem[] {
  const items: ParsedLineItem[] = [];
  let current: ParsedLineItem | null = null;

  const relevant = groups.filter((lg) => lg.y < descriptionY).sort((a, b) => b.y - a.y);

  const reassembled = reassemblePageBreaks(relevant);

  for (const lg of reassembled) {
    const sorted = [...lg.items].sort((a, b) => a.x - b.x);
    const lineText = reconstructLine(sorted).trim();
    if (!lineText) continue;

    if (/^\s*DESCRIPTION\b/i.test(lineText) && /\bQTY\b/i.test(lineText)) continue;

    if (/Commodities requiring/i.test(lineText)) break;
    if (/NOTE:\s*Liability/i.test(lineText)) break;
    if (/Customer acknowledges/i.test(lineText)) break;
    if (/certify that/i.test(lineText)) break;
    if (/Carrier Signature/i.test(lineText)) break;
    if (/Shipper Signature/i.test(lineText)) break;

    if (isItemHeader(sorted)) {
      if (current) items.push(current);
      const qty = parseInt(sorted[sorted.length - 1].text.replace(/,/g, ""), 10);
      const category = reconstructLine(sorted.slice(0, -1)).trim();
      const isNotes = /^notes\b/i.test(category);

      current = {
        category,
        description: "",
        label: "",
        dimensions: "",
        quantity: qty,
        qty_unit: "pcs",
        _isNotes: isNotes,
        _descLines: [],
      };
    } else if (/^notes$/i.test(lineText)) {
      // slip-parse-08: a qty-less QuickBooks notes item renders as a bare `notes` row. It is its own
      // item, not a continuation of the previous line (INV 4575: `notes` / `DELIVER SECOND - LABEL
      // BUILDING B` was being appended to the 12" piece's description). Its lines are kept only so
      // tagOffloadZones() can read zone markers; without one it is filtered out like any notes item.
      if (current) items.push(current);
      current = {
        category: "notes",
        description: "",
        label: "",
        dimensions: "",
        quantity: 0,
        qty_unit: "pcs",
        _isNotes: true,
        _bareNotes: true,
        _descLines: [],
      };
    } else if (current) {
      if (current._isNotes) {
        if (current._bareNotes) current._descLines!.push(lineText); // slip-parse-08
        continue;
      }

      const dimMatch = lineText.match(
        /(\d[\d.\/\-]*(?:\s+\d+\/\d+)?)\s*["”]?\s*[xX×]\s*(\d[\d.\/\-]*(?:\s+\d+\/\d+)?)\s*["”]?\s*[xX×]\s*(\d[\d.\/\-]*(?:\s+\d+\/\d+)?)\s*["”]?/
      );
      if (dimMatch && !current.dimensions) {
        current.dimensions = withTaperLead(lineText, dimMatch, current);
      }

      if (
        !/^\d+\s*pieces?\s*per\s*bundle/i.test(lineText) &&
        !/^LABEL\s+AS\s+INDICATED/i.test(lineText) &&
        !/^NO\s+LABEL/i.test(lineText)
      ) {
        current._descLines!.push(lineText);
      }

      // slip-parse-01: once a description starts, keep appending continuation lines until the
      // dimension line — QuickBooks wraps long descriptions (laminate facer spec on line 2).
      if (current._descOpen) {
        if (dimMatch) current._descOpen = false;
        else if (
          !/^\d+\s*pieces?\s*per\s*bundle/i.test(lineText) &&
          !/^LABEL\s+AS\s+INDICATED/i.test(lineText) &&
          !/^NO\s+LABEL/i.test(lineText)
        ) {
          current.description = (current.description + " " + lineText).replace(/\s+/g, " ").trim();
        }
      } else if (!current.description) {
        if (/Foam Block/i.test(lineText)) {
          current.description = lineText;
        } else if (/Laminate/i.test(lineText) && !/specify Laminate type/i.test(lineText)) {
          current.description = lineText;
        } else if (/Holey Board/i.test(lineText)) {
          current.description = lineText;
        } else if (/Insulperm/i.test(lineText)) {
          current.description = lineText;
        }
        if (current.description && !dimMatch) current._descOpen = true;
      }
    }
  }

  if (current) items.push(current);

  // slip-parse-10: computed before the notes filter — on a slip with no ordinal, bare notes drop out.
  const slipZoned = slipHasZoneOrdinal(items);

  return items
    .filter((item) => {
      // slip-parse-08: a bare notes row carrying a zone marker survives to tagOffloadZones(), which drops it.
      if (item._bareNotes && slipZoned && hasZoneMarker(item._descLines || [])) return true; // slip-parse-10: zoned slips only
      if (item._isNotes) return false;
      if (/credit card|processing fee/i.test((item.category || "") + " " + (item._descLines || []).join(" ") + " " + (item.description || ""))) return false;
      if (!item.quantity || item.quantity <= 0) return false;
      return true;
    })
    .map((item) => {
      if (!item.description && item._descLines!.length) {
        item.description = item._descLines!
          .filter((l) => !/^\d+\s*pieces?\s*per/i.test(l))
          .join(" — ")
          .slice(0, 200);
      }
      item.qty_unit = /BDFT\s*per\s*piece/i.test(item._descLines!.join(" ")) ? "bdft" : "pcs";
      const thkSrc = [item.category, item.description, ...(item._descLines || [])].join(" ");
      if (/holey board|insulperm/i.test(thkSrc)) {
        const thk = extractThickness(thkSrc);
        if (thk != null) item.thickness = thk;
      }
      // slip-parse-05 (lbz-parse-01 parity): full row text for offload-zone / density-conflict
      // detection — consumed and deleted by tagOffloadZones()/parseDoc(), never reaches the caller.
      item._rawText = thkSrc;
      // slip-parse-08: the row's lines kept separate for zone-marker detection (deleted in parseDoc()).
      item._zoneLines = [item.category || "", ...(item._descLines || [])];
      // slip-parse-01: laminate lines must carry a facer spec. Strip the base
      // "Laminate/laminate N# density" boilerplate; if nothing is left, flag it.
      if (/laminate/i.test((item.category || "") + " " + (item.description || ""))) {
        const facer = (item.description || "")
          .replace(/laminate\s*\/?\s*laminate/gi, " ")
          .replace(/\d+(?:\.\d+)?\s*#/g, " ")
          .replace(/\b(density|laminate)\b/gi, " ")
          .replace(/[\s\-–—>.,:;]+/g, " ")
          .trim();
        if (!facer) item.facer_missing = true;
      }
      delete item._descOpen;
      delete item._isNotes;
      delete item._bareNotes;
      delete item._descLines;
      return item;
    });
}

// slip-parse-02: parity with legacy dropHbBdftSummaries() in jobs/packing-slip-parser.js. A Holey
// Board / Insulperm row with no thickness whose QTY exactly equals the board-feet of the consecutive
// thickness rows directly below it is the slip's BDFT-total declaration, not a product (INV 4466:
// 5,612 = 15x5.25x8 + 31x6.25x8 + 33x7.25x8 + 23x8.25x8). Drop it ONLY on an exact checksum.
const BDFT_PER_INCH_2X4 = 8;

function dropHbBdftSummaries(items: ParsedLineItem[]): ParsedLineItem[] {
  const isHB = (it: ParsedLineItem) =>
    /holey board|insulperm/i.test((it.category || "") + " " + (it.description || ""));
  const out: ParsedLineItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (isHB(it) && it.thickness == null) {
      let sum = 0;
      let n = 0;
      for (let j = i + 1; j < items.length && isHB(items[j]) && items[j].thickness != null; j++) {
        sum += (items[j].thickness as number) * items[j].quantity * BDFT_PER_INCH_2X4;
        n++;
      }
      if (n > 0 && Math.round(sum) === Math.round(it.quantity)) continue;
    }
    out.push(it);
  }
  return out;
}

// ─── Offload zone detection ───────────────────────────────────────────────
// slip-parse-05: verbatim behavioral port of legacy lbz-parse-01 (jobs/packing-slip-parser.js) —
// same regexes, constants and order of operations. Some customer packing slips break a job into
// delivery "zones" — pieces must be offloaded/labeled in a specific sequence per drop area. Three
// real wordings are known (lbz-parse-01's two, plus INV 4575's `DELIVER <ORD> - LABEL …` from
// slip-parse-08); add a new one as a single entry in each list below (in BOTH parsers).
// slip-parse-10: zones require an ordinal somewhere on the slip — label wording alone never zones.
const ZONE_ORDINAL_WORDS: Record<string, number> = { FIRST: 1, SECOND: 2, THIRD: 3, FOURTH: 4, FIFTH: 5, SIXTH: 6 };

const ZONE_ORDINAL_PATTERNS = [
  /OFFLOAD\s+(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH)\b/i,
  /(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH)\s+TO\s+DELIVER/i,
  /DELIVER\s+(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH)\b/i, // slip-parse-08: INV 4575 "DELIVER FIRST - LABEL BUILDING A"
];

const ZONE_LABEL_PATTERNS = [
  /Label\s*&\s*segregate\s+as:\s*(.+)/i,
  /LABEL\s+as\s+(.+)/i,
  /DELIVER\s+(?:FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH)\b\W*LABEL\s+(.+)/i, // slip-parse-08: INV 4575
];

// A zone-density group's piece count can be embedded as "{27 pieces}" — real slips have also been
// seen with a stray ")" closing the brace instead of "}".
const ZONE_BRACE_PIECES_RE = /\{\s*(\d+)\s*pieces?\s*[\}\)]/i;

function extractZoneOrdinal(text: string | undefined): number | null {
  if (!text) return null;
  for (const re of ZONE_ORDINAL_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const n = ZONE_ORDINAL_WORDS[m[1].toUpperCase()];
      if (n) return n;
    }
  }
  return null;
}

// Trim, strip a trailing run of "-"/">"/whitespace, collapse internal whitespace. Key = uppercase
// of the same normalized string, so "Ambulance Canopy" / "AMBULANCE CANOPY -" map to one zone.
function normalizeZoneLabel(raw: string | null | undefined): string {
  return String(raw || "")
    .replace(/[\s\-–—>]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractZoneLabel(text: string | undefined): { display: string; key: string } | null {
  if (!text) return null;
  for (const re of ZONE_LABEL_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const display = normalizeZoneLabel(m[1]);
      if (display) return { display, key: display.toUpperCase() };
    }
  }
  return null;
}

// slip-parse-08: true when any of the given lines carries a zone ordinal or label marker.
function hasZoneMarker(lines: string[]): boolean {
  return lines.some((t) => extractZoneOrdinal(t) != null || extractZoneLabel(t) != null);
}

// slip-parse-10: a slip is zoned only if some row carries a zone ORDINAL. "We label all sorts of
// parts that aren't zoned" (Steve), so without one, label wording has no zone meaning. Scans the
// same lines tagOffloadZones() does (_zoneLines, else category + continuation lines, which also
// covers a bare-notes item's _descLines before parseLineItems() builds _zoneLines).
function slipHasZoneOrdinal(items: ParsedLineItem[]): boolean {
  return items.some((item) =>
    (item._zoneLines || [item.category || "", ...(item._descLines || [])])
      .some((t) => extractZoneOrdinal(t) != null));
}

function extractBracePieceCount(text: string | undefined): number | null {
  if (!text) return null;
  const m = text.match(ZONE_BRACE_PIECES_RE);
  return m ? parseInt(m[1], 10) : null;
}

function extractDensityValue(text: string | undefined): number | null {
  if (!text) return null;
  const m = String(text).match(/(\d+(?:\.\d+)?)\s*#/);
  return m ? parseFloat(m[1]) : null;
}

type ZoneGroup = { baseline: number; sum: number };

// Walk the parsed line items in document order, detecting zone marker rows, the BDFT-total row
// that (usually) follows, and the per-thickness piece rows after that. Tags each piece row with
// offload_seq / zone_label / zone_bdft, drops marker and BDFT-total rows, and returns per-group
// checksum warnings plus a warning for any zone whose ordinal was never stated. Items outside any
// zone context pass through unchanged.
function tagOffloadZones(items: ParsedLineItem[]): {
  items: ParsedLineItem[];
  zonesFound: number;
  warnings: OffloadWarning[];
} {
  // slip-parse-10: no ordinal anywhere on the slip → not zoned; every row passes through untouched.
  if (!slipHasZoneOrdinal(items)) return { items, zonesFound: 0, warnings: [] };

  const zoneInfo = new Map<string, { display: string; seq: number | null }>();
  const warnings: OffloadWarning[] = [];
  const tagged: ParsedLineItem[] = [];

  let pending: { key: string; display: string } | null = null; // zone currently open
  let awaitingSummary = false; // next no-thickness row may declare this group's BDFT total
  let group: ZoneGroup | null = null; // open BDFT-total group awaiting checksum

  function closeGroup() {
    const g = group as ZoneGroup | null;
    if (g && g.baseline != null && Math.round(g.sum) !== Math.round(g.baseline)) {
      const open = pending as { key: string; display: string } | null;
      warnings.push({
        type: "checksum_mismatch",
        zone_label: open ? open.display : null,
        expected_bdft: g.baseline,
        computed_bdft: g.sum,
      });
    }
    group = null;
  }

  for (const item of items) {
    const headerText = item.category || "";
    // slip-parse-08: real slips put the markers on the header row's continuation lines (INV 4404:
    // `OFFLOAD FIRST` / `Label & segregate as: …` under a BDFT-total row) or on a qty-less notes row
    // (INV 4575), not only in the category, so scan each line of the row separately.
    const zoneLines = item._zoneLines || [headerText];
    let ord: number | null = null;
    let lbl: { display: string; key: string } | null = null;
    for (const t of zoneLines) {
      if (ord == null) ord = extractZoneOrdinal(t);
      if (lbl == null) lbl = extractZoneLabel(t);
    }

    if (ord != null || lbl != null) {
      closeGroup();
      const prev = pending as { key: string; display: string } | null;
      const key = lbl ? lbl.key : prev ? prev.key : null;
      if (key) {
        const display = lbl ? lbl.display : prev!.display;
        pending = { key, display };
        const info = zoneInfo.get(key) || { display, seq: null };
        if (!info.display) info.display = display;
        if (ord != null && info.seq == null) info.seq = ord;
        zoneInfo.set(key, info);
      }
      awaitingSummary = true;
      // slip-parse-08: a marker in the category, or on a notes row, makes a marker-only row. A marker
      // only in a product row's continuation lines means the row itself belongs to the zone: fall
      // through, so a no-thickness row is that group's BDFT-total row and a thickness row is a piece.
      if (hasZoneMarker([headerText]) || /^notes\b/i.test(headerText)) continue; // marker rows aren't real line items
    }

    if (!pending) {
      tagged.push(item); // not inside any zone context
      continue;
    }
    const zone = pending as { key: string; display: string };

    const wasAwaitingSummary = awaitingSummary;
    awaitingSummary = false;

    const thk = extractThickness(item._rawText ?? "");
    const brace = extractBracePieceCount(item._rawText);
    const g = group as ZoneGroup | null;

    if (thk != null) {
      // Piece row.
      if (brace != null) {
        // Self-contained: the row's own QTY column is the BDFT for this single row; the real
        // piece count is the {N pieces} brace.
        const bdft = item.quantity;
        const expected = thk * brace * BDFT_PER_INCH_2X4;
        if (Math.round(expected) !== Math.round(bdft)) {
          warnings.push({
            type: "checksum_mismatch", zone_label: zone.display,
            expected_bdft: bdft, computed_bdft: expected,
          });
        }
        item.quantity = brace;
        item.zone_bdft = bdft;
      } else if (g) {
        g.sum += thk * item.quantity * BDFT_PER_INCH_2X4;
        item.zone_bdft = g.baseline;
      } else {
        // Single-line density group with no separate BDFT-total row — QTY is already the real
        // piece count; nothing to check.
        item.zone_bdft = null;
      }
      item.thickness = thk;
      item.offload_seq = zoneInfo.get(zone.key)!.seq;
      item.zone_label = zone.display;
      item._zoneKey = zone.key;
      tagged.push(item);
      continue;
    }

    // No thickness: a BDFT-total declaration row if we just saw a marker, else an unrelated
    // description line (passes through untouched).
    if (wasAwaitingSummary) {
      group = { baseline: item.quantity, sum: 0 };
      continue; // BDFT-total rows aren't real line items
    }

    tagged.push(item);
  }

  closeGroup();

  for (const info of Array.from(zoneInfo.values())) {
    if (info.seq == null) warnings.push({ type: "missing_ordinal", zone_label: info.display });
  }

  // Final pass: resolve every tagged piece row's seq/label from zoneInfo. A zone's ordinal can be
  // stated on any of its density groups (format B states it only on the first).
  for (const item of tagged) {
    if (item._zoneKey) {
      const info = zoneInfo.get(item._zoneKey)!;
      item.offload_seq = info.seq;
      item.zone_label = info.display;
      delete item._zoneKey;
    }
  }

  return { items: tagged, zonesFound: zoneInfo.size, warnings };
}

// Flags a line whose category density ("Holey Board:2.0#") disagrees with the density stated in
// its own description text ("Holey Board 1.0#") — the correct density needs a human call before
// job create.
function tagDensityConflicts(items: ParsedLineItem[]): ParsedLineItem[] {
  for (const item of items) {
    const catDensity = extractDensityValue(item.category);
    const descDensity = extractDensityValue(item.description);
    if (catDensity != null && descDensity != null && Math.abs(catDensity - descDensity) > 1e-9) {
      item.density_conflict = { category_density: catDensity, description_density: descDensity };
    }
  }
  return items;
}

// ─── Main document parser ─────────────────────────────────────────────────

function parseDoc(rawItems: RawItem[]): ParsedDoc {
  const data: ParsedDoc = {
    invoice_number: "",
    date: "",
    bill_to: { company: "", street: "", city: "", state: "", zip: "" },
    ship_to: { company: "", attention: "", street: "", city: "", state: "", zip: "" },
    ship_date: "",
    ship_via: "",
    contact_name: "",
    contact_phone: "",
    po_number: "",
    line_items: [],
    offload_zones_enabled: 0,
    offload_warnings: [],
  };

  const groups = groupByY(rawItems, 3);
  groups.sort((a, b) => b.y - a.y);
  for (const g of groups) g.items.sort((a, b) => a.x - b.x);

  const lines: ReconstructedLine[] = groups.map((g) => ({
    y: g.y,
    items: g.items,
    text: reconstructLine(g.items),
  }));

  let billToIdx = -1;
  let shipDateHdrIdx = -1;
  let descriptionIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (/BILL\s+TO/i.test(t) && /SHIP\s+TO/i.test(t)) billToIdx = i;
    if (/SHIP\s+DATE/i.test(t) && (/SHIP\s+VIA/i.test(t) || /SHIPMENT\s+CONTACT/i.test(t) || /PHONE/i.test(t)))
      shipDateHdrIdx = i;
    if (/^\s*DESCRIPTION\b/i.test(t) && /\bQTY\b/i.test(t) && descriptionIdx < 0) descriptionIdx = i;
  }

  if (billToIdx >= 0) {
    const m = lines[billToIdx].text.match(/INVOICE\s*#\s*(\S+)/i);
    if (m) data.invoice_number = m[1].trim();
  }

  if (billToIdx >= 0 && billToIdx + 1 < lines.length) {
    const m = lines[billToIdx + 1].text.match(/DATE\s+(\d{2}\/\d{2}\/\d{4})/i);
    if (m) data.date = m[1].trim();
  }

  if (shipDateHdrIdx >= 0) {
    const hdrLine = lines[shipDateHdrIdx];
    const valIdx = shipDateHdrIdx + 1;

    let contactHdrX: number | null = null;
    let poHdrX: number | null = null;

    for (const it of hdrLine.items) {
      if (/PHONE/i.test(it.text) && contactHdrX === null) contactHdrX = it.x;
      if (/PURCHASE/i.test(it.text) && poHdrX === null) poHdrX = it.x;
    }

    if (valIdx < lines.length) {
      const valItems = [...lines[valIdx].items].sort((a, b) => a.x - b.x);

      for (const it of valItems) {
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(it.text.trim())) {
          data.ship_date = it.text.trim();
          break;
        }
      }

      if (contactHdrX !== null && poHdrX !== null) {
        const contactPoMid = (contactHdrX + poHdrX) / 2;
        const shipViaParts: string[] = [];
        const contactParts: string[] = [];
        const poParts: string[] = [];

        for (const it of valItems.slice(1)) {
          if (it.x < contactHdrX - 20) {
            shipViaParts.push(it.text.trim());
          } else if (it.x < contactPoMid) {
            contactParts.push(it.text.trim());
          } else {
            poParts.push(it.text.trim());
          }
        }

        data.ship_via = shipViaParts.join(" ").trim();
        data.contact_name = contactParts.join(" ").trim();
        data.po_number = poParts.join(" ").trim();
      } else {
        if (valItems.length >= 2) data.ship_via = valItems[1].text.trim();
        if (valItems.length >= 4) {
          data.po_number = valItems[valItems.length - 1].text.trim();
          data.contact_name = valItems
            .slice(2, -1)
            .map((it) => it.text.trim())
            .join(" ")
            .trim();
        } else if (valItems.length === 3) {
          data.po_number = valItems[2].text.trim();
        }
      }

      if (valIdx + 1 < lines.length) {
        const phoneLine = lines[valIdx + 1];
        if (contactHdrX !== null) {
          const phoneItems = phoneLine.items.filter(
            (it) => it.x >= (contactHdrX as number) - 30 && it.x < (poHdrX ?? Infinity)
          );
          data.contact_phone = phoneItems.map((it) => it.text.trim()).join("").trim();
        } else {
          for (const it of phoneLine.items) {
            if (/[\d(][\d\/\-().ext\s]{6,}/.test(it.text)) {
              data.contact_phone = it.text.trim();
              break;
            }
          }
        }
      }

      if (!data.po_number && valItems.length >= 2) {
        for (let vi = valItems.length - 1; vi >= 1; vi--) {
          const t = valItems[vi].text.trim();
          if (/^\d{2}\/\d{2}\/\d{4}$/.test(t)) continue;
          if (/^\d{3}[\-\/]\d{3}[\-\/]\d{4}/.test(t)) continue;
          if (/^CARRIER$/i.test(t)) continue;
          data.po_number = t;
          break;
        }
      }
    }
  }

  if (data.contact_name && data.contact_phone) {
    const trailingPhone = data.contact_name.match(/\s+([\d(]+[\d\-\/()]{0,5})$/);
    if (trailingPhone) {
      data.contact_phone = trailingPhone[1] + data.contact_phone;
      data.contact_name = data.contact_name.slice(0, -trailingPhone[0].length).trim();
    }
  }

  if (data.contact_name && !data.contact_phone) {
    const phoneInName = data.contact_name.match(
      /\s*(\(?\w?\)?\s*\d{3}[\-\/\.\s]\d{3}[\-\/\.\s]\d{4}(?:\s*(?:x|ext\.?)\s*\d+)?)\s*$/i
    );
    if (phoneInName) {
      data.contact_phone = phoneInName[1].trim();
      data.contact_name = data.contact_name.slice(0, -phoneInName[0].length).trim();
    }
  }

  if (data.contact_phone) {
    data.contact_phone = data.contact_phone.replace(/\//g, "-").replace(/^\(c\)/i, "").trim();
  }

  if (billToIdx >= 0) {
    const hdrItems = [...lines[billToIdx].items].sort((a, b) => a.x - b.x);
    let billToX: number | null = null,
      shipToX: number | null = null,
      invoiceX: number | null = null;

    for (const it of hdrItems) {
      if (/BILL/i.test(it.text) && billToX === null) billToX = it.x;
      if (/SHIP/i.test(it.text) && it.x > (billToX ?? -1) && shipToX === null) shipToX = it.x;
      if (/INVOICE/i.test(it.text) && invoiceX === null) invoiceX = it.x;
    }

    if (billToX !== null && shipToX !== null) {
      const mid = (billToX + shipToX) / 2;
      const shipRightBound = invoiceX !== null ? invoiceX - 5 : Infinity;
      const startY = lines[billToIdx].y;

      const addrEndLine = lines.find(
        (l) => l.y < startY && (/SHIPMENT\s+CONTACT/i.test(l.text) || /SHIP\s+DATE/i.test(l.text))
      );
      const endY = addrEndLine ? addrEndLine.y : -Infinity;

      const billRows: string[] = [];
      const shipRows: string[] = [];

      const addrGroups = groups.filter((g) => g.y < startY && g.y > endY).sort((a, b) => b.y - a.y);

      for (const g of addrGroups) {
        const billItems = g.items.filter((it) => it.x <= mid).sort((a, b) => a.x - b.x);
        const shipItems = g.items.filter((it) => it.x > mid && it.x < shipRightBound).sort((a, b) => a.x - b.x);
        if (billItems.length) billRows.push(billItems.map((it) => it.text).join(" ").trim());
        if (shipItems.length) shipRows.push(shipItems.map((it) => it.text).join(" ").trim());
      }

      data.bill_to = parseBillTo(billRows);
      data.ship_to = parseShipTo(shipRows);
    }
  }

  if (descriptionIdx >= 0) {
    data.line_items = parseLineItems(groups, lines[descriptionIdx].y);
  }

  // slip-parse-05: legacy parseDoc tail order, verbatim — tagOffloadZones → zone flags on the doc →
  // dropHbBdftSummaries → tagDensityConflicts → delete _rawText → qty filter (below).
  // ord-dash-03: the same check tagOffloadZones() opens with, kept for the batch upload's warning.
  data.zone_ordinal_seen = slipHasZoneOrdinal(data.line_items || []);
  const zoneResult = tagOffloadZones(data.line_items || []);
  data.line_items = zoneResult.items;
  data.offload_zones_enabled = zoneResult.zonesFound > 0 ? 1 : 0;
  data.offload_warnings = zoneResult.warnings;
  data.line_items = dropHbBdftSummaries(data.line_items);
  tagDensityConflicts(data.line_items);
  data.line_items.forEach((li) => {
    delete li._rawText;
    delete li._zoneLines;
  });

  data.line_items = (data.line_items || []).filter((li) => {
    const qty = Number(li.quantity);
    return qty && qty > 0;
  });

  return data;
}

// ─── Field mapping onto the order-entry form ──────────────────────────────

// MM/DD/YYYY (as extracted) → YYYY-MM-DD (<input type="date">). Ported from prefillForm().
function toIsoDate(mmddyyyy: string): string | undefined {
  const parts = mmddyyyy.split("/");
  if (parts.length !== 3) return undefined;
  return `${parts[2]}-${parts[0].padStart(2, "0")}-${parts[1].padStart(2, "0")}`;
}

function mapToPrefill(data: ParsedDoc): PackingSlipPrefill {
  const prefill: PackingSlipPrefill = {};

  // Customer + ship-to fields come from the SHIP TO block, not BILL TO — matches
  // jobs/index.html's prefillForm() (`f-customer` is set from data.ship_to.company).
  if (data.ship_to.company) {
    prefill.customer = data.ship_to.company;
    prefill.ship_to_company = data.ship_to.company;
  }
  if (data.ship_to.attention) prefill.ship_to_attention = data.ship_to.attention;
  if (data.ship_to.street) prefill.ship_to_street = data.ship_to.street;
  if (data.ship_to.city) prefill.ship_to_city = data.ship_to.city;
  if (data.ship_to.state) prefill.ship_to_state = data.ship_to.state;
  if (data.ship_to.zip) prefill.ship_to_zip = data.ship_to.zip;

  if (data.po_number) prefill.po_number = data.po_number;
  if (data.invoice_number) prefill.invoice_number = data.invoice_number;

  if (data.contact_name) prefill.contact_name = data.contact_name;
  if (data.contact_phone) prefill.contact_phone = data.contact_phone;

  if (data.ship_date) {
    const iso = toIsoDate(data.ship_date);
    if (iso) prefill.ship_date = iso;
  }

  prefill.offload_zones_enabled = !!data.offload_zones_enabled;
  prefill.offload_warnings = data.offload_warnings;
  prefill.zone_ordinal_seen = !!data.zone_ordinal_seen;

  if (data.line_items.length) {
    prefill.line_items = data.line_items.map((li) => {
      const descParts = [li.description];
      if (li.label) descParts.push("– " + li.label);
      return {
        part_number: "",
        description: descParts.filter(Boolean).join(" ").trim(),
        quantity: String(li.quantity ?? 1),
        dimensions: li.dimensions || "",
        category: li.category,
        thickness: li.thickness,
        facer_missing: li.facer_missing,
        offload_seq: li.offload_seq ?? null,
        zone_label: li.zone_label ?? null,
        zone_bdft: li.zone_bdft ?? null,
        ...(li.density_conflict ? { density_conflict: li.density_conflict } : {}),
        density: deriveDensity(
          [li.category, li.description, li.label, ...(li._descLines ?? [])].filter(Boolean).join(" ")
        ),
      };
    });
  }

  return prefill;
}

// ─── Public API ───────────────────────────────────────────────────────────

// P431 — derive the density code from a line item's combined text. The number comes from the
// `X.X#` pound marker (a DECIMAL is required, so product codes like "#206" and weights never
// match). Suffix is V when the item is virgin (the word VIRGIN, or a "- V" header code),
// otherwise RC — RECYCLE/Regrind/RC/"- RC" and also the no-keyword products (Holey Board /
// Insulperm, Laminate) which carry no virgin/RC word on the slip. Output matches the legacy
// density field: "1.0 RC", "1.25 V". Detection is per line item (a slip can mix V and RC).
function deriveDensity(text: string): string {
  const m = text.match(/(\d+\.\d+)\s*#/);
  if (!m) return "";
  const num = m[1];
  const isVirgin = /\bVIRGIN\b/i.test(text) || /[-–]\s*V\b/.test(text);
  return `${num} ${isVirgin ? "V" : "RC"}`;
}

export async function parsePackingSlip(file: File): Promise<ParsePackingSlipResult> {
  try {
    const lib = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await lib.getDocument({ data: arrayBuffer }).promise;
    const numPages = pdf.numPages;
    let rawItems: RawItem[] = [];

    for (let p = 1; p <= numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const vp = page.getViewport({ scale: 1 });
      const pageHeight = vp.height;
      const yOffset = (p - 1) * pageHeight;

      const pageItems: RawItem[] = tc.items
        .filter((item: any) => item.str && item.str.trim())
        .map((item: any) => ({
          text: item.str,
          x: item.transform[4],
          y: item.transform[5] - yOffset,
          width: item.width || 0,
          page: p,
        }));

      rawItems = rawItems.concat(pageItems);
    }

    const data = parseDoc(rawItems);
    return { success: true, data: mapToPrefill(data), filename: file.name };
  } catch (err: any) {
    return { success: false, error: err?.message || "Could not extract text from PDF" };
  }
}

// slip-parse-04: pure internals for scripts/packing-slip-parity.mjs. Not used at runtime.
export const _internal = { parseDoc, mapToPrefill };
