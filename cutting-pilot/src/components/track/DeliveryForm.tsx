"use client";
// src/components/track/DeliveryForm.tsx — trk-02
// Screen 2's form, fully controlled: every answer, photo and signature lives in TrackApp's state, so an error or the
// queued card never loses what the driver filled in. Photos arrive already compressed (lib/compressPhoto.ts).
import { useRef } from "react";
import { Camera, X } from "lucide-react";
import { compressPhoto } from "@/lib/compressPhoto";
import SignaturePad, { type Stroke } from "./SignaturePad";
import type { TFn } from "./trackLang";

export interface DeliveryFormState {
  accepted: "yes" | "partial" | "no" | null;
  damages: boolean;
  damageNotes: string;
  damagePhotos: string[]; // JPEG data URLs
  bolPhoto: string | null; // JPEG data URL
  additionalInfo: string;
  driverSig: Stroke[];
  customerSig: Stroke[];
}

export const EMPTY_FORM: DeliveryFormState = {
  accepted: null,
  damages: false,
  damageNotes: "",
  damagePhotos: [],
  bolPhoto: null,
  additionalInfo: "",
  driverSig: [],
  customerSig: [],
};

export const MAX_PHOTOS = 4;
const compress = (f: File) => compressPhoto(f, 1600, 0.75);

export function missingItems(f: DeliveryFormState, t: TFn): string[] {
  const out: string[] = [];
  if (!f.accepted) out.push(t("track.missAccepted"));
  if (!f.bolPhoto) out.push(t("track.missPhoto"));
  if (f.driverSig.length === 0) out.push(t("track.missDriver"));
  if (f.customerSig.length === 0) out.push(t("track.missCustomer"));
  return out;
}

function Segmented<V extends string>({
  value, options, onChange, testId,
}: { value: V | null; options: { v: V; label: string; tone?: "ok" | "warn" | "bad" }[]; onChange: (v: V) => void; testId: string }) {
  const on = (tone?: string) =>
    tone === "bad" ? "bg-[var(--danger-bg)] text-[var(--danger-text)] border-transparent"
      : tone === "warn" ? "bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-border)]"
        : "bg-[var(--success-bg)] text-[var(--success-text)] border-transparent";
  return (
    <div className={`grid gap-2`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }} role="radiogroup" data-testid={testId}>
      {options.map((o) => {
        const sel = value === o.v;
        return (
          <button key={o.v} type="button" role="radio" aria-checked={sel} data-value={o.v} onClick={() => onChange(o.v)}
            className={`min-h-[56px] rounded-xl border-2 text-lg font-bold ${sel ? on(o.tone) : "bg-surface text-text border-border"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export default function DeliveryForm({
  form, setForm, t, onPhotoError,
}: {
  form: DeliveryFormState;
  setForm: (u: (f: DeliveryFormState) => DeliveryFormState) => void;
  t: TFn;
  onPhotoError: () => void;
}) {
  const bolInput = useRef<HTMLInputElement>(null);
  const dmgInput = useRef<HTMLInputElement>(null);
  const showDamage = form.damages || (form.accepted !== null && form.accepted !== "yes");
  const label = "block text-lg font-bold mb-2";

  async function onBolPhoto(files: FileList | null) {
    const f = files?.[0];
    if (!f) return;
    try {
      const url = await compress(f);
      setForm((s) => ({ ...s, bolPhoto: url }));
    } catch {
      onPhotoError();
    }
  }
  async function onDamagePhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_PHOTOS - form.damagePhotos.length;
    const picked = Array.from(files).slice(0, Math.max(0, room));
    try {
      const urls = await Promise.all(picked.map(compress));
      setForm((s) => ({ ...s, damagePhotos: [...s.damagePhotos, ...urls].slice(0, MAX_PHOTOS) }));
    } catch {
      onPhotoError();
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <span className={label}>{t("track.q1")}</span>
        <Segmented
          testId="q-accepted"
          value={form.accepted}
          onChange={(v) => setForm((s) => ({ ...s, accepted: v }))}
          options={[
            { v: "yes", label: t("track.yes"), tone: "ok" },
            { v: "partial", label: t("track.partial"), tone: "warn" },
            { v: "no", label: t("track.no"), tone: "bad" },
          ]}
        />
      </div>

      <div>
        <span className={label}>{t("track.q2")}</span>
        <Segmented
          testId="q-damage"
          value={form.damages ? "yes" : "no"}
          onChange={(v) => setForm((s) => ({ ...s, damages: v === "yes" }))}
          options={[
            { v: "no", label: t("track.no"), tone: "ok" },
            { v: "yes", label: t("track.yes"), tone: "bad" },
          ]}
        />
        {showDamage && (
          <div className="mt-3 space-y-3" data-testid="damage-section">
            <label className="block">
              <span className="block text-base font-semibold mb-1">{t("track.damageNotes")}</span>
              <textarea
                value={form.damageNotes}
                onChange={(e) => setForm((s) => ({ ...s, damageNotes: e.target.value }))}
                placeholder={t("track.damageNotesPh")}
                rows={3}
                className="w-full rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] p-3 text-base"
              />
            </label>
            <div>
              <div className="flex flex-wrap gap-2">
                {form.damagePhotos.map((p, i) => (
                  <div key={i} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p} alt="" className="h-20 w-20 rounded-lg object-cover border border-border" />
                    <button type="button" aria-label={t("track.remove")}
                      onClick={() => setForm((s) => ({ ...s, damagePhotos: s.damagePhotos.filter((_, j) => j !== i) }))}
                      className="absolute -top-2 -right-2 h-8 w-8 rounded-full bg-[var(--danger-bg)] text-[var(--danger-text)] flex items-center justify-center">
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              {form.damagePhotos.length < MAX_PHOTOS && (
                <button type="button" onClick={() => dmgInput.current?.click()} data-testid="add-damage-photos"
                  className="mt-2 min-h-[48px] px-4 rounded-xl border-2 border-border text-base font-semibold inline-flex items-center gap-2">
                  <Camera size={18} aria-hidden="true" /> {t("track.addDamagePhotos")}
                </button>
              )}
              <div className="text-sm text-muted mt-1">{t("track.photosCount", { n: form.damagePhotos.length })}</div>
              <input ref={dmgInput} type="file" accept="image/*" multiple className="hidden" data-testid="damage-input"
                onChange={(e) => { void onDamagePhotos(e.target.files); e.target.value = ""; }} />
            </div>
          </div>
        )}
      </div>

      <div>
        <span className={label}>{t("track.q3")}</span>
        {form.bolPhoto ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={form.bolPhoto} alt="" className="h-28 w-24 rounded-lg object-cover border border-border" data-testid="bol-thumb" />
            <button type="button" onClick={() => bolInput.current?.click()}
              className="min-h-[48px] px-4 rounded-xl border-2 border-border text-base font-semibold">
              {t("track.retake")}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => bolInput.current?.click()} data-testid="take-bol-photo"
            className="w-full min-h-[56px] rounded-xl border-2 border-dashed border-border text-lg font-bold inline-flex items-center justify-center gap-2">
            <Camera size={22} aria-hidden="true" /> {t("track.takePhoto")}
          </button>
        )}
        <input ref={bolInput} type="file" accept="image/*" capture="environment" className="hidden" data-testid="bol-input"
          onChange={(e) => { void onBolPhoto(e.target.files); e.target.value = ""; }} />
      </div>

      <label className="block">
        <span className={label}>{t("track.q4")}</span>
        <textarea
          value={form.additionalInfo}
          onChange={(e) => setForm((s) => ({ ...s, additionalInfo: e.target.value }))}
          placeholder={t("track.additionalPh")}
          rows={2}
          className="w-full rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] p-3 text-base"
        />
      </label>

      <div className="space-y-4">
        <span className={label}>{t("track.q5")}</span>
        <SignaturePad testId="sig-driver" label={t("track.driverSig")} clearLabel={t("track.clear")} hint={t("track.signHere")}
          strokes={form.driverSig} onChange={(s) => setForm((f) => ({ ...f, driverSig: s }))} />
        <SignaturePad testId="sig-customer" label={t("track.customerSig")} clearLabel={t("track.clear")} hint={t("track.signHere")}
          strokes={form.customerSig} onChange={(s) => setForm((f) => ({ ...f, customerSig: s }))} />
      </div>
    </div>
  );
}
