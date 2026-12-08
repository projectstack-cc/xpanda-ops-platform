// src/lib/board/printCutList.ts
// jbr-01 — one-tap cut-list printing for the order panel (and jbr-04's row button). Always builds
// from a fresh GET /v2/api/board/:id, so it never prints stale line items. The PDF loads in an
// off-screen iframe (not display:none — browsers won't print that) and prints from there; when the
// browser can't do that, it opens in a new tab instead.
import { buildCutListPdf } from "@/lib/cutList";

const CLEANUP_FALLBACK_MS = 60_000;
const LOAD_TIMEOUT_MS = 10_000;

export async function printCutList(jobId: string, opts: { includeChunks?: boolean } = {}): Promise<void> {
  const res = await fetch(`/v2/api/board/${jobId}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok || !data.job) throw new Error(data?.error || "Couldn't load this order.");

  const bytes = await buildCutListPdf(
    { ...data.job, line_items: data.line_items ?? [] },
    { includeChunkBreakdown: !!opts.includeChunks },
  );
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));

  const iframe = document.createElement("iframe");
  iframe.title = "Cut list print";
  iframe.setAttribute("aria-hidden", "true");
  iframe.tabIndex = -1;
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:1000px;border:0;";

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    iframe.remove();
    URL.revokeObjectURL(url);
  };

  try {
    // Phones without an inline PDF viewer would print a blank placeholder — go straight to a tab.
    if (navigator.pdfViewerEnabled === false) throw new Error("No inline PDF viewer");
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("PDF frame didn't load")), LOAD_TIMEOUT_MS);
      iframe.onload = () => {
        window.clearTimeout(timer);
        resolve();
      };
      iframe.src = url;
      document.body.appendChild(iframe);
    });
    const win = iframe.contentWindow;
    if (!win) throw new Error("No print frame");
    // Deferred: removing the frame inside its own print call can cancel the job.
    win.addEventListener("afterprint", () => window.setTimeout(cleanup, 1000), { once: true });
    win.focus();
    win.print();
  } catch {
    iframe.remove();
    if (!window.open(url, "_blank")) {
      cleanup();
      throw new Error("Couldn't open the cut list. Allow pop-ups for this site and try again.");
    }
  }
  window.setTimeout(cleanup, CLEANUP_FALLBACK_MS);
}
