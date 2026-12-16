// src/app/legal/privacy/page.tsx  →  /v2/legal/privacy  (acct-01)
// PUBLIC (middleware exemption): the Privacy Policy URL registered for the Intuit QuickBooks app. Ported word for
// word from legal/_archived/privacy.html. Do not edit the legal wording.

export const metadata = {
  title: "Privacy Policy — XPanda Ops Platform",
};

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p className="meta">Effective date: July 1, 2026 &nbsp;·&nbsp; XPanda Foam, LLC</p>

      <p>This Privacy Policy describes how XPanda Foam, LLC (&quot;XPanda,&quot; &quot;we,&quot; &quot;us,&quot; &quot;our&quot;) collects, uses, and protects information in connection with the XPanda Ops Platform and its QuickBooks Online integration.</p>

      <h2>1. Scope</h2>
      <p>The XPanda Ops Platform is an internal business application used exclusively by XPanda Foam employees and authorized contractors. It is not a public-facing product or service offered to third parties.</p>

      <h2>2. Information We Access from QuickBooks Online</h2>
      <p>With your authorization via Intuit&apos;s OAuth 2.0 flow, the XPanda Ops Platform reads the following data from your connected QuickBooks Online company file:</p>
      <ul>
        <li>Customer name and reference identifiers</li>
        <li>Invoice numbers and transaction dates</li>
        <li>Billing and shipping addresses</li>
        <li>Line item details (item names, descriptions, quantities, and amounts)</li>
      </ul>
      <p>We do not access financial account credentials, payment card numbers, bank account information, or any data beyond what is necessary to create and manage production and shipping jobs.</p>

      <h2>3. How We Use This Information</h2>
      <p>Data retrieved from QuickBooks Online is used solely to:</p>
      <ul>
        <li>Create job records in the XPanda Ops Platform corresponding to QBO invoices</li>
        <li>Pre-populate shipping address and line item details for production workflow</li>
        <li>Display job and customer information to authorized XPanda personnel</li>
      </ul>
      <p>We do not use this data for advertising, marketing, or any purpose unrelated to XPanda&apos;s internal operations.</p>

      <h2>4. Data Storage and Security</h2>
      <p>Retrieved invoice data is stored in XPanda&apos;s internal database hosted on Cloudflare&apos;s infrastructure. OAuth access tokens are stored securely and are used only to authenticate API requests on your behalf. Refresh tokens are used solely to maintain continuous access without requiring repeated manual authorization.</p>
      <p>We implement reasonable technical and organizational safeguards to protect this data against unauthorized access, disclosure, or loss.</p>

      <h2>5. Data Sharing</h2>
      <p>We do not sell, rent, or share data retrieved from QuickBooks Online with any third parties, except as required by law or as necessary to operate the application (e.g., our hosting provider, Cloudflare).</p>

      <h2>6. Data Retention</h2>
      <p>Job records created from QBO invoice data are retained for as long as necessary to support XPanda&apos;s operational and record-keeping requirements. OAuth tokens are overwritten or deleted when a connection is revoked or re-authorized.</p>

      <h2>7. Your Rights</h2>
      <p>You may revoke the XPanda Ops Platform&apos;s access to your QuickBooks Online data at any time through your Intuit account settings. Revocation will prevent the application from retrieving new invoice data but will not automatically delete job records already created.</p>

      <h2>8. Intuit&apos;s Privacy Practices</h2>
      <p>Data handled by Intuit in connection with QuickBooks Online is governed by <a href="https://www.intuit.com/privacy/statement/" target="_blank" rel="noopener">Intuit&apos;s Privacy Statement</a>. XPanda is not responsible for Intuit&apos;s privacy practices.</p>

      <h2>9. Changes to This Policy</h2>
      <p>We may update this Privacy Policy from time to time. The effective date at the top of this page reflects the date of the most recent revision. Continued use of the application following any update constitutes acceptance of the revised policy.</p>

      <h2>10. Contact</h2>
      <p>If you have questions about this Privacy Policy or our data practices, please contact XPanda Foam, LLC via the contact information on file with Intuit&apos;s developer portal.</p>
    </>
  );
}
