// src/lib/nav.ts — nav-01
// The v2 top-nav model: five groups plus the Admin gear. Pure data + pure functions so PlatformHeader's
// visibility and active-state logic is testable (nav.selfcheck.ts).
//
// Each item's `perms` are the keys middleware.ts's PERMISSION_MAP gates that page on; ANY one grants it
// (same any-of semantics as middleware). The selfcheck parses middleware.ts and asserts this per href.
//
// Not in the nav by design: /v2/dock (dock kiosk, dock-10) and /v2/carrier (external Carrier View).
// The Hole Cutter is a panel inside /v2/cutting/crosscutter (no route of its own), so it has no item.

export type Perms = Record<string, { view?: boolean; edit?: boolean }>;

export interface NavItem {
  label: string;
  href: string;
  perms: string[];
  /** Optional muted one-line description shown under the label in the desktop menu. */
  desc?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export interface VisibleGroup extends NavGroup {
  /** Exactly one visible item: render as a plain link labelled with that item's label. */
  single: boolean;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "orders",
    label: "Orders",
    items: [
      { label: "Job Board", href: "/v2/board", perms: ["jobs"] },
      { label: "Orders desk", href: "/v2/orders", perms: ["orders"] },
      { label: "Schedule", href: "/v2/schedule", perms: ["schedule"] },
      { label: "Schedule desk", href: "/v2/schedule/desk", perms: ["schedule.desk"] },
      { label: "Daily Tasks", href: "/v2/tasks", perms: ["tasks.manage"] },
    ],
  },
  {
    id: "logistics",
    label: "Logistics",
    items: [
      { label: "Dashboard", href: "/v2/logistics", perms: ["logistics.dashboard"], desc: "Shipments, BOLs and change warnings" },
      { label: "Load Builder", href: "/v2/logistics/load-builder", perms: ["logistics.load-builder"] },
      { label: "Dock loading", href: "/v2/logistics/loading", perms: ["logistics.loading"] },
      { label: "Loading TV", href: "/v2/loading", perms: ["logistics.loading.tv"] },
      { label: "BOL email queue", href: "/v2/logistics/bol-email", perms: ["logistics.bol"] },
      { label: "Invoice analytics", href: "/v2/logistics/invoice-analytics", perms: ["logistics.dashboard"] },
    ],
  },
  {
    id: "floor",
    label: "Floor",
    items: [
      { label: "Cutting lines", href: "/v2/cutting", perms: ["manufacturing.cutting"] },
      { label: "Cross Cutter", href: "/v2/cutting/crosscutter", perms: ["manufacturing.cutting"] },
      { label: "Production log", href: "/v2/production", perms: ["production.log"] },
      { label: "Production schedule", href: "/v2/production/schedule", perms: ["production.manage"] },
      { label: "Production TV", href: "/v2/production/tv", perms: ["production.tv", "production.log"] },
      { label: "Shift Notes", href: "/v2/notes", perms: ["notes"] },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    items: [
      { label: "Block Calculator", href: "/v2/blocks/calculator", perms: ["manufacturing.calculators"] },
      { label: "Taper Nesting", href: "/v2/blocks", perms: ["manufacturing.blocks"] },
    ],
  },
  {
    id: "quality",
    label: "Quality",
    items: [
      { label: "QC", href: "/v2/qc", perms: ["qc"] },
      { label: "Marina inspections", href: "/v2/qc/marina", perms: ["qc.marina"] },
      { label: "Safety", href: "/v2/safety", perms: ["safety"] },
      { label: "Safety records", href: "/v2/safety/manage", perms: ["safety.manage"] },
      { label: "Reports", href: "/v2/reports", perms: ["reports"] },
    ],
  },
];

/** The Admin gear (right cluster) — not a group. Gated on `admin`, as before nav-01. */
export const ADMIN_ITEM: NavItem = { label: "Admin", href: "/v2/admin", perms: ["admin"] };

export function canSeeItem(item: NavItem, isAdmin: boolean, permissions: Perms): boolean {
  return isAdmin || item.perms.some((k) => !!permissions?.[k]?.view);
}

export function visibleGroups(isAdmin: boolean, permissions: Perms): VisibleGroup[] {
  const out: VisibleGroup[] = [];
  for (const g of NAV_GROUPS) {
    const items = g.items.filter((i) => canSeeItem(i, isAdmin, permissions));
    if (items.length === 0) continue;
    out.push({ ...g, items, single: items.length === 1 });
  }
  return out;
}

function matchesPrefix(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href.endsWith("/") ? href : href + "/");
}

/** Longest-prefix match across every item (and the Admin gear). null when nothing matches. */
export function activeHref(pathname: string): string | null {
  let best: string | null = null;
  for (const item of [...NAV_GROUPS.flatMap((g) => g.items), ADMIN_ITEM]) {
    if (matchesPrefix(pathname, item.href) && (!best || item.href.length > best.length)) best = item.href;
  }
  return best;
}

/** The id of the group owning activeHref(pathname); null for the Admin gear or no match. */
export function activeGroup(pathname: string): string | null {
  const href = activeHref(pathname);
  if (!href) return null;
  return NAV_GROUPS.find((g) => g.items.some((i) => i.href === href))?.id ?? null;
}
