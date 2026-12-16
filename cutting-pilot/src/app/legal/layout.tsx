// src/app/legal/layout.tsx — acct-01
// Public legal pages (the Intuit QuickBooks app's EULA / Privacy URLs). Light, readable document layout like the
// legacy pages had: forces light mode for /v2/legal only (same pattern as track/layout.tsx; localStorage untouched).
// No PlatformHeader, nav or bell, so a signed-out visitor never triggers /api/auth/me.
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: `document.documentElement.setAttribute('data-theme','light');` }} />
      <div className="min-h-screen bg-bg text-text">
        <div className="legal-doc mx-auto max-w-[760px] px-6 pt-14 pb-20 text-[15px] leading-[1.7]">
          {/* Plain <img>: basePath does NOT prefix it (/logo/xpanda.png is served by the legacy app, same host). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo/xpanda.png" alt="xPanda" height={30} className="h-[30px] w-auto block mb-12" />
          {children}
        </div>
      </div>
      <style>{`
        .legal-doc h1 { font-size: 28px; font-weight: 700; margin-bottom: 8px; line-height: 1.3; }
        .legal-doc .meta { font-size: 13px; color: var(--muted); margin-bottom: 40px; }
        .legal-doc h2 { font-size: 16px; font-weight: 700; margin: 32px 0 8px; }
        .legal-doc p { margin-bottom: 14px; }
        .legal-doc ul { margin: 0 0 14px 20px; list-style: disc; }
        .legal-doc ul li { margin-bottom: 6px; }
        .legal-doc a { color: #2563eb; text-decoration: underline; }
      `}</style>
    </>
  );
}
