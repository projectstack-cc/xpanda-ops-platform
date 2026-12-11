// src/app/chat/page.tsx  →  /v2/chat (chat-03)
// Server shell, same pattern as /v2/notes: identity + permissions from validateSession, the platform header,
// then the client board. Gated on `chat` by middleware (PERMISSION_MAP /v2/chat).
import { headers } from "next/headers";
import PlatformHeader from "@/components/PlatformHeader";
import ChatBoard from "./ChatBoard";
import { validateSession } from "@/lib/session";
import { getEnv } from "@/lib/db";

export const metadata = {
  title: "xPanda Chat — v2",
};

export default async function ChatPage() {
  const h = await headers();
  const userName = h.get("X-User-Name") ?? "";
  const cookieHeader = h.get("cookie");

  const { DB } = await getEnv();
  const session = await validateSession(DB, cookieHeader);

  const isAdmin = session?.isAdministrator ?? false;
  const permissions = session?.permissions ?? {};

  return (
    <div className="h-[100dvh] flex flex-col bg-bg overflow-hidden">
      <PlatformHeader
        userName={userName}
        isAdmin={isAdmin}
        permissions={permissions}
        currentPath="/v2/chat"
        title="Chat"
      />
      <ChatBoard />
    </div>
  );
}
