"use client";
// src/components/track/DestinationCard.tsx — trk-02
// "Deliver to" card: address, tap-to-call, the two Maps buttons, delivery time, and (full mode, Screen 1) load x/y,
// carrier + trailer, instructions, commodity and the offload zones.
import { MapPin, Phone } from "lucide-react";
import type { TrackLookup } from "./trackApi";
import { phoneLinks } from "./trackApi";
import type { TFn } from "./trackLang";

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="py-2 border-t border-border-light">
      <div className="text-sm font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className="text-base whitespace-pre-line">{value}</div>
    </div>
  );
}

export default function DestinationCard({ data, t, full }: { data: TrackLookup; t: TFn; full: boolean }) {
  const st = data.ship_to;
  const cityLine = [st?.city, [st?.state, st?.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const phones = phoneLinks(data.contact_info);
  const multi = (data.load_count ?? 0) > 1 && data.load_number != null;
  return (
    <section className="rounded-2xl bg-surface border border-border shadow-sm p-4" data-testid="destination-card">
      <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
        <MapPin size={16} aria-hidden="true" /> {t("track.deliverTo")}
      </div>
      <div className="mt-1 text-lg font-bold leading-snug">{st?.company || "—"}</div>
      {st?.attention && <div className="text-base">{st.attention}</div>}
      <div className="text-base">{st?.street}</div>
      {st?.street2 && <div className="text-base">{st.street2}</div>}
      <div className="text-base">{cityLine}</div>

      {data.maps && (
        <div className="grid grid-cols-2 gap-3 mt-3">
          <a href={data.maps.apple} target="_blank" rel="noopener noreferrer" data-testid="maps-apple"
            className="min-h-[56px] rounded-xl bg-[var(--primary-bg)] text-[var(--primary-text)] text-base font-bold flex items-center justify-center text-center px-2">
            {t("track.appleMaps")}
          </a>
          <a href={data.maps.google} target="_blank" rel="noopener noreferrer" data-testid="maps-google"
            className="min-h-[56px] rounded-xl bg-[var(--primary-bg)] text-[var(--primary-text)] text-base font-bold flex items-center justify-center text-center px-2">
            {t("track.googleMaps")}
          </a>
        </div>
      )}

      {phones.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-3">
          {phones.map((p) => (
            <a key={p.href} href={p.href} data-testid="tel-link"
              className="min-h-[48px] px-4 rounded-xl border border-border text-base font-semibold inline-flex items-center gap-2">
              <Phone size={18} aria-hidden="true" /> {t("track.call", { phone: p.label })}
            </a>
          ))}
        </div>
      )}

      <div className="mt-3">
        <Row label={t("track.deliveryTime")} value={data.delivery_time} />
        {full && (
          <>
            {multi && <Row label={t("track.load")} value={t("track.loadOf", { x: data.load_number!, y: data.load_count! })} />}
            <Row label={t("track.carrier")} value={data.carrier_name} />
            <Row label={t("track.trailer")} value={data.trailer_no} />
            <Row label={t("track.instructions")} value={data.special_instructions} />
            <Row label={t("track.contact")} value={data.contact_info} />
            <Row label={t("track.commodity")} value={data.commodity_description} />
            {data.zones && data.zones.length > 0 && (
              <div className="py-2 border-t border-border-light" data-testid="zones">
                <div className="text-sm font-semibold uppercase tracking-wide text-muted">{t("track.zones")}</div>
                <ol className="mt-1 space-y-1">
                  {data.zones.map((z, i) => (
                    <li key={i} className="text-base">
                      <span className="font-semibold">{i + 1}.</span> {t("track.zonePcs", { label: z.label, n: z.pieces })}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
