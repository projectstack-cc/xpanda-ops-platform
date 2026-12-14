// src/app/track/layout.tsx — trk-02
// The driver track page is light mode only (outdoor phones, the customer's receiver reading over a shoulder). The
// root layout's pre-hydration script picks the stored theme (dark by default); this runs right after it, before the
// page paints, and forces light for /v2/track only. localStorage is not touched, so the rest of v2 keeps its theme.
export default function TrackLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: `document.documentElement.setAttribute('data-theme','light');` }} />
      {children}
    </>
  );
}
