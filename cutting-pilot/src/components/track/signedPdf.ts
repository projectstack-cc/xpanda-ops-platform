"use client";
// src/components/track/signedPdf.ts — trk-02
// The stamped signed BOL, built the way legacy track/index.html does it: bolShared `generatePdf` for the original
// copy (legacy `generatePdf([bol], { previewOnly: true })`, no copyType), then legacy `stampCopy`: customer signature,
// driver (carrier) signature and today's date at legacy's SLOTS, unchanged. trk-02 adds the delivery answers
// (accepted / damage) as two small lines in the blank box left of "Customer acknowledges delivery…".
// No fuel-surcharge lines: legacy's in-generatePdf fetch is signed-in only, so a driver's copy never had them.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { generatePdf, isLikelyFontBytes, SCRIPT_FONT_ASSET_PATH, TEMPLATE_ASSET_PATH_BY_COPY_TYPE, type BolRecord } from "@/lib/bolShared";
import { fetchBodyFontBytes } from "@/lib/bolDomGlue";

// Legacy track/index.html SLOTS (pdf-lib points, bottom-left origin) — keep identical.
const SLOTS = {
  customer: { x: 380, y: 175, w: 160, h: 32 },
  carrier: { x: 390, y: 45, w: 110, h: 32 },
  date: { x: 513, y: 45, w: 58, h: 16 },
};
// trk-02: the delivery answers, in the empty box at the left of the customer-acknowledgement row.
const ANSWERS = { x: 64, y: 200, size: 10, lineH: 14 };

// The template and fonts are fetched once, when Screen 2 opens (prefetchPdfAssets), so a driver who loses signal at
// the customer's dock can still build the signed PDF and queue it. A failed fetch isn't cached: the next call retries.
type Assets = { templateBytes: ArrayBuffer; scriptFontBytes: ArrayBuffer | null; bodyFontBytes: Awaited<ReturnType<typeof fetchBodyFontBytes>> };
let assetsPromise: Promise<Assets> | null = null;

async function loadAssets(): Promise<Assets> {
  const tplRes = await fetch(TEMPLATE_ASSET_PATH_BY_COPY_TYPE.default);
  if (!tplRes.ok) throw new Error("BOL template not available");
  const templateBytes = await tplRes.arrayBuffer();
  const [scriptFontBytes, bodyFontBytes] = await Promise.all([scriptFont(), fetchBodyFontBytes()]);
  return { templateBytes, scriptFontBytes, bodyFontBytes };
}

export function prefetchPdfAssets(): Promise<Assets> {
  if (!assetsPromise) {
    assetsPromise = loadAssets().catch((e) => {
      assetsPromise = null;
      throw e;
    });
  }
  return assetsPromise;
}

async function scriptFont(): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(SCRIPT_FONT_ASSET_PATH);
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || ct.includes("text/html")) return null;
    const buf = await res.arrayBuffer();
    return isLikelyFontBytes(buf) ? buf : null;
  } catch {
    return null;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  return btoa(bin);
}

export async function buildSignedPdf(opts: {
  record: Record<string, unknown>;
  token: string;
  customerPng: string;
  driverPng: string;
  accepted: "yes" | "no" | "partial";
  damages: boolean;
}): Promise<Uint8Array> {
  const { templateBytes, scriptFontBytes, bodyFontBytes } = await prefetchPdfAssets();
  const base = await generatePdf([{ ...(opts.record as BolRecord), access_token: opts.token }], {
    templateBytes,
    scriptFontBytes,
    bodyFontBytes,
    trackingBaseUrl: window.location.origin,
  });

  // legacy stampCopy
  const doc = await PDFDocument.load(base);
  const page = doc.getPages()[0];
  const custPng = await doc.embedPng(opts.customerPng);
  page.drawImage(custPng, { x: SLOTS.customer.x, y: SLOTS.customer.y, width: SLOTS.customer.w, height: SLOTS.customer.h });
  const carrPng = await doc.embedPng(opts.driverPng);
  page.drawImage(carrPng, { x: SLOTS.carrier.x, y: SLOTS.carrier.y, width: SLOTS.carrier.w, height: SLOTS.carrier.h });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(new Date().toLocaleDateString("en-US"), { x: SLOTS.date.x + 2, y: SLOTS.date.y + 4, size: 11, font, color: rgb(0, 0, 0) });

  // trk-02: the answers (English — it's the office's document).
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const acc = opts.accepted === "yes" ? "Accepted" : opts.accepted === "partial" ? "Partial" : "Refused";
  page.drawText(`Delivery: ${acc}`, { x: ANSWERS.x, y: ANSWERS.y, size: ANSWERS.size, font: bold, color: rgb(0, 0, 0) });
  page.drawText(`Damage: ${opts.damages ? "Yes" : "No"}`, { x: ANSWERS.x, y: ANSWERS.y - ANSWERS.lineH, size: ANSWERS.size, font: bold, color: rgb(0, 0, 0) });
  page.drawText("Recorded via driver QR", { x: ANSWERS.x, y: ANSWERS.y - 2 * ANSWERS.lineH, size: 8, font, color: rgb(0.3, 0.3, 0.3) });
  return doc.save();
}
