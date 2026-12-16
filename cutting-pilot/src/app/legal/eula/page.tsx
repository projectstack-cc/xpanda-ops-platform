// src/app/legal/eula/page.tsx  →  /v2/legal/eula  (acct-01)
// PUBLIC (middleware exemption): the EULA URL registered for the Intuit QuickBooks app. Ported word for word from
// legal/_archived/eula.html. Do not edit the legal wording.
import Link from "next/link";

export const metadata = {
  title: "End-User License Agreement — XPanda Ops Platform",
};

export default function EulaPage() {
  return (
    <>
      <h1>End-User License Agreement</h1>
      <p className="meta">Effective date: July 1, 2026 &nbsp;·&nbsp; XPanda Foam, LLC</p>

      <p>This End-User License Agreement (&quot;Agreement&quot;) is a legal agreement between you and XPanda Foam, LLC (&quot;XPanda,&quot; &quot;we,&quot; &quot;us&quot;) governing your use of the XPanda Ops Platform application and its integration with Intuit QuickBooks Online (&quot;QBO&quot;).</p>

      <h2>1. License Grant</h2>
      <p>XPanda grants you a limited, non-exclusive, non-transferable license to access and use the XPanda Ops Platform solely for XPanda&apos;s internal business operations. This application is not made available to the general public.</p>

      <h2>2. QuickBooks Integration</h2>
      <p>The XPanda Ops Platform connects to Intuit QuickBooks Online via Intuit&apos;s published OAuth 2.0 API. By using this integration, you authorize the application to read invoice data — including customer information, invoice numbers, line items, and shipping addresses — from your connected QuickBooks Online company file. This data is used solely to create and manage production and shipping jobs within the XPanda Ops Platform.</p>

      <h2>3. Restrictions</h2>
      <p>You may not sublicense, sell, resell, transfer, assign, or otherwise commercially exploit this application. You may not reverse engineer, decompile, or disassemble the application. Access is restricted to authorized XPanda employees and contractors.</p>

      <h2>4. Data and Privacy</h2>
      <p>Data retrieved from QuickBooks Online is stored in XPanda&apos;s internal database and used only to fulfill XPanda&apos;s operational workflow. We do not sell or share this data with third parties. See our <Link href="/legal/privacy">Privacy Policy</Link> for full details.</p>

      <h2>5. Intellectual Property</h2>
      <p>All rights, title, and interest in the XPanda Ops Platform, including all intellectual property rights, are and shall remain the exclusive property of XPanda Foam, LLC.</p>

      <h2>6. Disclaimer of Warranties</h2>
      <p>The application is provided &quot;as is&quot; without warranty of any kind, express or implied, including but not limited to warranties of merchantability, fitness for a particular purpose, or non-infringement.</p>

      <h2>7. Limitation of Liability</h2>
      <p>In no event shall XPanda be liable for any indirect, incidental, special, or consequential damages arising out of or related to your use of the application, even if advised of the possibility of such damages.</p>

      <h2>8. Termination</h2>
      <p>XPanda may terminate your access to the application at any time, with or without cause. Upon termination, all licenses granted under this Agreement will immediately cease.</p>

      <h2>9. Governing Law</h2>
      <p>This Agreement shall be governed by and construed in accordance with the laws of the state in which XPanda Foam, LLC is incorporated, without regard to conflict of law principles.</p>

      <h2>10. Contact</h2>
      <p>Questions about this Agreement may be directed to XPanda Foam, LLC via the contact information on file with Intuit&apos;s developer portal.</p>
    </>
  );
}
