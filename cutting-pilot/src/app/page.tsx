// src/app/page.tsx  →  /v2/   (home-01)
// Link it as "/v2/" (trailing slash): the worker route is www.xpandaops.com/v2/*, which does NOT match a bare /v2
// (that falls through to Pages, whose fallback serves the root stub, which then sends it on to /v2/).
// The platform home. Server shell: validateSession for identity + permissions (no session → legacy login, back to
// /v2 after), users.shift for the greeting, then PlatformHeader + the client home. `home.manager` (or Administrator)
// gets the manager home; everyone else the floor home. /v2 is deliberately NOT in middleware's PERMISSION_MAP
// (every v2 route starts with /v2): signed-in only, no key. The legacy / and /manufacturing/ are stubs to here.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import PlatformHeader from "@/components/PlatformHeader";
import { validateSession } from "@/lib/session";
import { getEnv } from "@/lib/db";
import HomePage from "./HomePage";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "xPanda Operations Platform",
};

export default async function Home({ searchParams }: { searchParams: { access_denied?: string } }) {
  const h = await headers();
  const { DB } = await getEnv();
  const session = await validateSession(DB, h.get("cookie"));
  if (!session) {
    // Absolute URL: login lives on the legacy app, outside the /v2 basePath.
    const host = h.get("host") ?? "";
    const proto = h.get("x-forwarded-proto") ?? "https";
    redirect(`${proto}://${host}/login.html?next=/v2/`);
  }

  const row = await DB.prepare("SELECT shift FROM users WHERE id = ?").bind(session.userId).first<{ shift: string | null }>();
  const isAdmin = session.isAdministrator;
  const permissions = session.permissions ?? {};
  const isManager = isAdmin || !!permissions["home.manager"]?.view;
  const name = (session.displayName || "").trim() || session.username;

  return (
    <div className="min-h-screen flex flex-col bg-bg">
      <PlatformHeader
        userName={h.get("X-User-Name") || name}
        isAdmin={isAdmin}
        permissions={permissions}
        currentPath="/v2"
        title="Home"
      />
      <HomePage
        firstName={name.split(/\s+/)[0] || name}
        roleName={session.role}
        shift={row?.shift ?? null}
        isAdmin={isAdmin}
        permissions={permissions}
        isManager={isManager}
        accessDenied={!!searchParams.access_denied}
      />
    </div>
  );
}
