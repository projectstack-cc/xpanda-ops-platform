// /v2/orders/desk  ->  /v2/orders
// ord-dash-04: legacy test URL (the desk lived here while dark) -> redirect, query string kept
// (?basis=ship&view=calendar). redirect() paths are basePath-relative, so "/orders" lands on /v2/orders.
// Still gated by middleware's `/v2/orders` row. Delete once unused (see BACKLOG).
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function OrderDeskRedirect({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== undefined) qs.append(key, v);
    }
  }
  const query = qs.toString();
  redirect(query ? `/orders?${query}` : "/orders");
}
