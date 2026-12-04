// src/app/orders/page.tsx  →  /v2/orders
// ord-dash-04: server shell for the Order desk (To enter queue, KPIs, Needs attention, Recent orders,
// batch slip upload). Single-order entry is the desk's "New order" slide-over (OrderEntryForm embedded).
// Middleware gates this path on the `orders` permission (see PERMISSION_MAP). Data: GET /v2/api/orders/desk.
import { headers } from "next/headers";
import { validateSession } from "@/lib/session";
import { getEnv } from "@/lib/db";
import OrderDesk from "@/components/orders/desk/OrderDesk";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "xPanda Orders — v2",
};

export default async function OrdersPage() {
  const h = await headers();
  const userName = h.get("X-User-Name") ?? "";

  const { DB } = await getEnv();
  const session = await validateSession(DB, h.get("cookie"));

  const isAdmin = session?.isAdministrator ?? false;
  const permissions = session?.permissions ?? {};

  return <OrderDesk userName={userName} isAdmin={isAdmin} permissions={permissions} />;
}
