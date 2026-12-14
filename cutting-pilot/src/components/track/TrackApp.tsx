"use client";
// src/components/track/TrackApp.tsx — trk-02
// The driver page at /v2/track/:token (trk-01 API). Screens: 1 Pickup (issued), 2 Delivery (in_transit), 3 Done
// (delivered), plus loading (skeleton), invalid link and network error (Retry). Customer pickup confirms pickup
// silently and goes straight to Screen 2 (legacy P445).
//
// Offline-tolerant submit: the whole delivery body is put in IndexedDB (trackQueue.ts) before it's sent; on a
// network error / 5xx / 408 / 429 the "Saved on this phone" card retries on `online` and every 20 s; reopening the
// link with a queued delivery resumes sending straight away. A real 4xx shows the error and keeps the form (and
// signatures) as they were. The API is idempotent (`already: true`), so a retry after a lost response is safe.
// Pickup retries the same way, without IndexedDB.
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, WifiOff, AlertTriangle } from "lucide-react";
import { LANGS, type Lang } from "@/lib/i18n";
import { SkelBar, SkelRegion } from "@/components/skeleton/Skeleton";
import { useShowSkeleton } from "@/components/skeleton/useShowSkeleton";
import { useTrackLang, type TFn } from "./trackLang";
import { lookupTrack, postTrack, trackUrl, type TrackLookup } from "./trackApi";
import { deleteQueued, getQueued, putQueued } from "./trackQueue";
import DestinationCard from "./DestinationCard";
import DeliveryForm, { EMPTY_FORM, missingItems, type DeliveryFormState } from "./DeliveryForm";
import { signaturePng } from "./SignaturePad";
import { buildSignedPdf, bytesToBase64, prefetchPdfAssets } from "./signedPdf";

const RETRY_MS = 20_000;
const LANG_LABEL: Record<Lang, string> = { en: "English", es: "Español", ht: "Kreyòl" };

type Phase = "loading" | "invalid" | "network" | "ready";
type Send = { state: "idle" } | { state: "preparing" } | { state: "sending" } | { state: "queued" } | { state: "error"; message: string };

const dataUrlB64 = (u: string) => u.slice(u.indexOf(",") + 1);

function TopBar({ bol, lang, pick, t }: { bol: string | null; lang: Lang; pick: (l: Lang) => void; t: TFn }) {
  return (
    <header className="sticky top-0 z-10 bg-surface border-b border-border">
      <div className="max-w-xl mx-auto flex items-center gap-3 px-4 h-14">
        {/* Plain <img> (PlatformHeader pattern): /logo/xpanda.png is served by the legacy app on the same host. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo/xpanda.png" alt="xPanda" height={28} className="h-[28px] w-auto block" />
        <span className="flex-1 truncate text-base font-bold">{bol ? t("track.bol", { n: bol }) : ""}</span>
        <label className="sr-only" htmlFor="track-lang">{t("track.language")}</label>
        <select
          id="track-lang"
          data-testid="lang-select"
          value={lang}
          onChange={(e) => pick(e.target.value as Lang)}
          className="min-h-[44px] rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-2 text-base"
        >
          {LANGS.map((l) => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
        </select>
      </div>
    </header>
  );
}

function Notice({ tone, icon, title, body, children, testId }: {
  tone: "info" | "warn" | "bad" | "ok"; icon: React.ReactNode; title: string; body?: string; children?: React.ReactNode; testId?: string;
}) {
  const cls = tone === "bad" ? "border-[var(--danger-soft-border)] bg-[var(--danger-soft-bg)]"
    : tone === "warn" ? "border-[var(--warn-border)] bg-[var(--warn-bg)]"
      : "border-border bg-surface";
  return (
    <section className={`rounded-2xl border-2 p-5 ${cls}`} data-testid={testId} role={tone === "bad" ? "alert" : "status"}>
      <div className="flex items-start gap-3">
        <span className="shrink-0 mt-0.5">{icon}</span>
        <div className="min-w-0">
          <p className={`text-lg font-bold ${tone === "warn" ? "text-[var(--warn-text)]" : ""}`}>{title}</p>
          {body && <p className={`text-base mt-1 ${tone === "warn" ? "text-[var(--warn-text)]" : ""}`}>{body}</p>}
        </div>
      </div>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

const bigBtn = "w-full min-h-[56px] rounded-xl text-lg font-bold";
const primaryBtn = `${bigBtn} bg-[var(--brand)] text-white disabled:opacity-50`;
const ghostBtn = `${bigBtn} border-2 border-border bg-surface`;

export default function TrackApp({ token }: { token: string }) {
  const { lang, t, pick } = useTrackLang();
  const [phase, setPhase] = useState<Phase>("loading");
  const [data, setData] = useState<TrackLookup | null>(null);
  const [pickup, setPickup] = useState<Send>({ state: "idle" });
  const [delivery, setDelivery] = useState<Send>({ state: "idle" });
  const [form, setForm] = useState<DeliveryFormState>(EMPTY_FORM);
  const [photoError, setPhotoError] = useState(false);
  const busy = useRef(false);
  const showSkeleton = useShowSkeleton(phase === "loading");

  const stage = data?.stage ?? null;

  // --------------------------------------------------------------- sends
  const sendPickup = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPickup({ state: "sending" });
    const r = await postTrack(token, "/pickup");
    busy.current = false;
    if (r.kind === "ok") {
      setPickup({ state: "idle" });
      setData((d) => (d ? { ...d, stage: r.body.stage === "delivered" ? "delivered" : "in_transit" } : d));
      if (r.body.stage === "delivered") void refresh();
    } else if (r.kind === "retry") {
      setPickup({ state: "queued" });
    } else {
      setPickup({ state: "error", message: r.message });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const sendQueuedDelivery = useCallback(async () => {
    if (busy.current) return;
    const q = await getQueued(token);
    if (!q) return;
    busy.current = true;
    setDelivery({ state: "sending" });
    const r = await postTrack(token, "/delivery", q.body);
    busy.current = false;
    if (r.kind === "ok") {
      await deleteQueued(token);
      setDelivery({ state: "idle" });
      setData((d) => (d ? { ...d, stage: "delivered" } : d));
      void refresh();
    } else if (r.kind === "retry") {
      setDelivery({ state: "queued" });
    } else {
      // A real problem: drop the queued copy (it would fail again), keep the form as filled in.
      await deleteQueued(token);
      setDelivery({ state: "error", message: r.message });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // --------------------------------------------------------------- lookup
  const refresh = useCallback(async () => {
    const r = await lookupTrack(token);
    if (r.kind === "ok") {
      setData(r.body);
      setPhase("ready");
      return r.body;
    }
    return r.kind;
  }, [token]);

  const start = useCallback(async () => {
    setPhase("loading");
    const queued = await getQueued(token);
    const r = await lookupTrack(token);
    if (r.kind === "invalid") {
      if (queued) await deleteQueued(token);
      setPhase("invalid");
      return;
    }
    if (r.kind === "network") {
      if (queued) {
        // Offline with a delivery saved on this phone: show the queued card and keep trying.
        setData({ ok: true, stage: "in_transit", bol_number: null });
        setPhase("ready");
        setDelivery({ state: "queued" });
        void sendQueuedDelivery();
        return;
      }
      setPhase("network");
      return;
    }
    const body = r.body;
    setData(body);
    setPhase("ready");
    if (body.stage === "delivered") {
      if (queued) await deleteQueued(token);
      return;
    }
    if (queued) {
      setDelivery({ state: "queued" });
      void sendQueuedDelivery();
      return;
    }
    if (body.stage === "issued" && body.is_customer_pickup) void sendPickup();
  }, [token, sendPickup, sendQueuedDelivery]);

  useEffect(() => {
    void start();
  }, [start]);

  // Screen 2: fetch the PDF template + fonts now, while there's signal (submit may happen without any).
  useEffect(() => {
    if (stage === "in_transit") prefetchPdfAssets().catch(() => undefined);
  }, [stage]);

  // Retry while something is waiting for signal: on `online` and every 20 s.
  const waiting = delivery.state === "queued" || pickup.state === "queued";
  useEffect(() => {
    if (!waiting) return;
    const go = () => {
      if (delivery.state === "queued") void sendQueuedDelivery();
      else if (pickup.state === "queued") void sendPickup();
    };
    const id = window.setInterval(go, RETRY_MS);
    window.addEventListener("online", go);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", go);
    };
  }, [waiting, delivery.state, pickup.state, sendQueuedDelivery, sendPickup]);

  // --------------------------------------------------------------- submit
  async function submitDelivery() {
    if (!data || !form.accepted || !form.bolPhoto || missingItems(form, t).length) return;
    setDelivery({ state: "preparing" });
    let pdfB64: string;
    try {
      const pdf = await buildSignedPdf({
        record: data.pdf ?? {},
        token,
        customerPng: signaturePng(form.customerSig),
        driverPng: signaturePng(form.driverSig),
        accepted: form.accepted,
        damages: form.damages,
      });
      pdfB64 = bytesToBase64(pdf);
    } catch (e) {
      // Template/fonts come over the network too: no signal → the same calm retry card isn't possible without the
      // PDF, so say what happened and keep the form.
      setDelivery({ state: "error", message: t("track.pdfError", { msg: String((e as Error)?.message || e) }) });
      return;
    }
    const issue = form.damages || form.accepted !== "yes";
    const body = {
      accepted: form.accepted,
      damages: form.damages,
      damage_notes: form.damages ? form.damageNotes : undefined,
      additional_info: form.additionalInfo.trim() ? form.additionalInfo.trim() : undefined,
      signed_photo_base64: dataUrlB64(form.bolPhoto),
      signed_pdf_base64: pdfB64,
      damage_photos_base64: issue ? form.damagePhotos.map(dataUrlB64) : [],
    };
    await putQueued({ token, body, savedAt: new Date().toISOString() });
    await sendQueuedDelivery();
  }

  // --------------------------------------------------------------- render
  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-bg text-text text-base">
      <TopBar bol={data?.bol_number ?? null} lang={lang} pick={pick} t={t} />
      <main className="max-w-xl mx-auto px-4 py-4 pb-10 space-y-4">{children}</main>
    </div>
  );

  if (phase === "loading") {
    return shell(
      showSkeleton ? (
        <SkelRegion label={t("track.loading")} className="space-y-4">
          <div className="rounded-2xl bg-surface border border-border p-4 space-y-3">
            <SkelBar w="40%" h={14} />
            <SkelBar w="70%" h={22} />
            <SkelBar w="85%" h={16} />
            <SkelBar w="60%" h={16} />
            <div className="grid grid-cols-2 gap-3"><SkelBar h={56} /><SkelBar h={56} /></div>
          </div>
          <SkelBar h={56} />
        </SkelRegion>
      ) : null
    );
  }

  if (phase === "invalid") {
    return shell(
      <Notice tone="bad" testId="invalid" icon={<AlertTriangle size={26} className="text-danger-ink" aria-hidden="true" />}
        title={t("track.invalidTitle")} body={t("track.invalidBody")} />
    );
  }

  if (phase === "network" || !data) {
    return shell(
      <Notice tone="warn" testId="network-error" icon={<WifiOff size={26} className="text-[var(--warn-text)]" aria-hidden="true" />}
        title={t("track.netTitle")} body={t("track.netBody")}>
        <button type="button" className={primaryBtn} onClick={() => void start()} data-testid="retry">{t("track.retry")}</button>
      </Notice>
    );
  }

  // Screen 3 — Done
  if (stage === "delivered") {
    const until = data.signed_copy_until ? Date.parse(data.signed_copy_until) : NaN;
    const open = Number.isFinite(until) && until > Date.now();
    return shell(
      <section className="rounded-2xl bg-surface border border-border p-6 text-center" data-testid="done">
        <CheckCircle2 size={64} className="mx-auto text-success-ink" aria-hidden="true" />
        <p className="mt-3 text-xl font-bold">{t("track.doneTitle", { n: data.bol_number ?? "—" })}</p>
        {open ? (
          <div className="mt-5 space-y-2">
            <a href={trackUrl(token, "/signed")} target="_blank" rel="noopener noreferrer" data-testid="download-signed"
              className={`${primaryBtn} flex items-center justify-center`}>
              {t("track.download")}
            </a>
            <p className="text-base text-muted">
              {t("track.availableUntil", { time: new Date(until).toLocaleString(lang === "ht" ? "fr" : lang, { dateStyle: "medium", timeStyle: "short" }) })}
            </p>
          </div>
        ) : (
          <p className="mt-3 text-base text-muted">{t("track.linkClosed")}</p>
        )}
      </section>
    );
  }

  // Waiting / queued cards take over the screen; the form state stays in memory underneath.
  if (delivery.state === "queued" || delivery.state === "sending" && !form.accepted) {
    return shell(
      <Notice tone="info" testId="queued" icon={<Loader2 size={26} className="animate-spin text-muted" aria-hidden="true" />}
        title={t("track.queuedTitle")} body={t("track.queuedBody")}>
        <button type="button" className={ghostBtn} onClick={() => void sendQueuedDelivery()} data-testid="try-now">{t("track.tryNow")}</button>
      </Notice>
    );
  }

  // Screen 1 — Pickup
  if (stage === "issued") {
    const customerPickup = !!data.is_customer_pickup;
    return shell(
      <>
        {!customerPickup && <DestinationCard data={data} t={t} full />}
        {pickup.state === "queued" && (
          <Notice tone="info" testId="pickup-waiting" icon={<Loader2 size={26} className="animate-spin text-muted" aria-hidden="true" />}
            title={t("track.waitingSignal")} body={t("track.waitingBody")}>
            <button type="button" className={ghostBtn} onClick={() => void sendPickup()}>{t("track.tryNow")}</button>
          </Notice>
        )}
        {pickup.state === "error" && (
          <Notice tone="bad" testId="pickup-error" icon={<AlertTriangle size={26} className="text-danger-ink" aria-hidden="true" />}
            title={t("track.pickupError", { msg: pickup.message })} />
        )}
        {customerPickup ? (
          pickup.state !== "queued" && pickup.state !== "error" && (
            <Notice tone="info" icon={<Loader2 size={26} className="animate-spin text-muted" aria-hidden="true" />} title={t("track.loading")} />
          )
        ) : (
          <div className="space-y-2">
            <p className="text-base text-muted">{t("track.pickupHint")}</p>
            <button type="button" className={primaryBtn} data-testid="confirm-pickup"
              disabled={pickup.state === "sending" || pickup.state === "queued"} onClick={() => void sendPickup()}>
              {pickup.state === "sending" ? t("track.confirming") : t("track.confirmPickup")}
            </button>
          </div>
        )}
      </>
    );
  }

  // Screen 2 — Delivery
  const missing = missingItems(form, t);
  const sending = delivery.state === "preparing" || delivery.state === "sending";
  return shell(
    <>
      <DestinationCard data={data} t={t} full={false} />
      <section className="rounded-2xl bg-surface border border-border shadow-sm p-4">
        <h1 className="text-xl font-bold mb-4">{t("track.deliveryTitle")}</h1>
        <DeliveryForm form={form} setForm={(u) => setForm(u)} t={t} onPhotoError={() => setPhotoError(true)} />
      </section>
      {photoError && (
        <Notice tone="bad" icon={<AlertTriangle size={22} className="text-danger-ink" aria-hidden="true" />} title={t("track.photoError")} />
      )}
      {delivery.state === "error" && (
        <Notice tone="bad" testId="submit-error" icon={<AlertTriangle size={26} className="text-danger-ink" aria-hidden="true" />}
          title={t("track.submitError", { msg: delivery.message })} />
      )}
      <div className="space-y-3">
        {missing.length > 0 && (
          <div className="rounded-xl border border-border bg-surface p-3" data-testid="missing">
            <p className="text-base font-semibold">{t("track.missing")}</p>
            <ul className="list-disc pl-5 text-base">
              {missing.map((m) => <li key={m}>{m}</li>)}
            </ul>
          </div>
        )}
        <button type="button" className={primaryBtn} data-testid="submit-delivery" disabled={missing.length > 0 || sending}
          onClick={() => { setPhotoError(false); void submitDelivery(); }}>
          {delivery.state === "preparing" ? t("track.preparing") : sending ? t("track.submitting") : t("track.submit")}
        </button>
      </div>
    </>
  );
}
