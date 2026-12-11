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

/** home-01: the lucide icons nav items may use (all already used elsewhere in the platform). */
export const NAV_ICONS = [
  "Anchor", "Boxes", "Calculator", "Calendar", "CheckCircle2", "ClipboardList", "Clock", "Columns2", "FileCheck",
  "FilePlus", "FileSpreadsheet", "FileStack", "Layers", "ListChecks", "Maximize2", "MessageSquare", "MessagesSquare", "PackageOpen",
  "PencilLine", "Scissors", "Settings", "Tag", "TriangleAlert", "Truck", "Wrench",
] as const;
export type NavIcon = (typeof NAV_ICONS)[number];

export interface NavItem {
  label: string;
  href: string;
  perms: string[];
  /** home-01: lucide icon name for the home tiles (HomeIcon maps it; every name must be in NAV_ICONS). */
  icon: NavIcon;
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
      { label: "Job Board", href: "/v2/board", perms: ["jobs"], icon: "Columns2" },
      { label: "Orders desk", href: "/v2/orders", perms: ["orders"], icon: "FilePlus" },
      { label: "Schedule", href: "/v2/schedule", perms: ["schedule"], icon: "Calendar" },
      { label: "Schedule desk", href: "/v2/schedule/desk", perms: ["schedule.desk"], icon: "ClipboardList" },
      { label: "Daily Tasks", href: "/v2/tasks", perms: ["tasks.manage"], icon: "ListChecks" },
    ],
  },
  {
    id: "logistics",
    label: "Logistics",
    items: [
      { label: "Dashboard", href: "/v2/logistics", perms: ["logistics.dashboard"], icon: "Truck", desc: "Shipments, BOLs and change warnings" },
      { label: "Load Builder", href: "/v2/logistics/load-builder", perms: ["logistics.load-builder"], icon: "Boxes" },
      { label: "Dock loading", href: "/v2/logistics/loading", perms: ["logistics.loading"], icon: "PackageOpen" },
      { label: "Loading TV", href: "/v2/loading", perms: ["logistics.loading.tv"], icon: "Maximize2" },
      { label: "BOL email queue", href: "/v2/logistics/bol-email", perms: ["logistics.bol"], icon: "FileStack" },
      { label: "Invoice analytics", href: "/v2/logistics/invoice-analytics", perms: ["logistics.dashboard"], icon: "Tag" },
    ],
  },
  {
    id: "floor",
    label: "Floor",
    items: [
      { label: "Cutting lines", href: "/v2/cutting", perms: ["manufacturing.cutting"], icon: "Scissors" },
      { label: "Cross Cutter", href: "/v2/cutting/crosscutter", perms: ["manufacturing.cutting"], icon: "Layers" },
      { label: "Production log", href: "/v2/production", perms: ["production.log"], icon: "PencilLine" },
      { label: "Production schedule", href: "/v2/production/schedule", perms: ["production.manage"], icon: "Clock" },
      { label: "Production TV", href: "/v2/production/tv", perms: ["production.tv", "production.log"], icon: "Maximize2" },
      { label: "Shift Notes", href: "/v2/notes", perms: ["notes"], icon: "MessageSquare" },
      { label: "Chat", href: "/v2/chat", perms: ["chat"], icon: "MessagesSquare", desc: "Cutting · Logistics / Dock · Production" },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    items: [
      { label: "Block Calculator", href: "/v2/blocks/calculator", perms: ["manufacturing.calculators"], icon: "Calculator" },
      { label: "Taper Nesting", href: "/v2/blocks", perms: ["manufacturing.blocks"], icon: "Wrench" },
    ],
  },
  {
    id: "quality",
    label: "Quality",
    items: [
      { label: "QC", href: "/v2/qc", perms: ["qc"], icon: "CheckCircle2" },
      { label: "Marina inspections", href: "/v2/qc/marina", perms: ["qc.marina"], icon: "Anchor" },
      { label: "Safety", href: "/v2/safety", perms: ["safety"], icon: "TriangleAlert" },
      { label: "Safety records", href: "/v2/safety/manage", perms: ["safety.manage"], icon: "FileCheck" },
      { label: "Reports", href: "/v2/reports", perms: ["reports"], icon: "FileSpreadsheet" },
    ],
  },
];

/** The Admin gear (right cluster) — not a group. Gated on `admin`, as before nav-01. */
export const ADMIN_ITEM: NavItem = { label: "Admin", href: "/v2/admin", perms: ["admin"], icon: "Settings" };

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
