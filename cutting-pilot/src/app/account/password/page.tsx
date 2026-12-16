// src/app/account/password/page.tsx  →  /v2/account/password  (acct-01; port of account/_archived/password.html)
// Voluntary self-service password change. Any signed-in user: no PERMISSION_MAP row matches /v2/account, so the
// middleware gates it on login only (signed-out → /login.html). The backend stays legacy for now:
// POST /api/auth/change-password (_worker.js/routes/auth.js).
import { headers } from "next/headers";
import PlatformHeader from "@/components/PlatformHeader";
import ChangePasswordForm from "@/components/account/ChangePasswordForm";
import { validateSession } from "@/lib/session";
import { getEnv } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Change Password — xPanda Ops",
};

export default async function ChangePasswordPage() {
  const h = await headers();
  const userName = h.get("X-User-Name") ?? "";

  const { DB } = await getEnv();
  const session = await validateSession(DB, h.get("cookie"));

  return (
    <div className="min-h-screen flex flex-col bg-bg text-text">
      <PlatformHeader
        userName={userName}
        isAdmin={session?.isAdministrator ?? false}
        permissions={session?.permissions ?? {}}
        currentPath="/v2/account/password"
        title="Change password · v2"
      />
      <ChangePasswordForm />
    </div>
  );
}
