// src/app/track/[token]/page.tsx  ->  /v2/track/:token — trk-02
// The driver page for the QR on every BOL. PUBLIC (trk-01's middleware exemption): the token is the credential and
// the API validates it. Thin server shell; everything is client-side in components/track. Dark until trk-04 (legacy
// track/index.html serves every real QR until then).
import type { Metadata, Viewport } from "next";
import TrackApp from "@/components/track/TrackApp";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "XPanda — Delivery",
  robots: { index: false, follow: false },
};

// No zoom on input focus (iOS); inputs are also ≥ 16 px.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function TrackPage({ params }: { params: { token: string } }) {
  return <TrackApp token={params.token} />;
}
