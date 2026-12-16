"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, Settings, X } from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";
import NotificationBell from "@/components/NotificationBell";
import ChatUnreadButton from "@/components/ChatUnreadButton";
import SignOutSessionModal, { type OpenSession } from "@/components/SignOutSessionModal";
import { HeaderLangMenu, LangSegmented } from "@/components/HeaderLangMenu";
import { ADMIN_ITEM, NAV_GROUPS, activeGroup, activeHref, canSeeItem, visibleGroups, type VisibleGroup } from "@/lib/nav";

// Schedule board only (`autoHide` prop) — idle delay before the overlay nav auto-hides.
const NAV_AUTO_HIDE_IDLE_MS = 5_000;

// nav-01: desktop group menus — mouse hover opens after this delay, leaving button + menu closes after
// the close delay (so a diagonal move into the menu doesn't close it). Touch/pen never open on hover.
const MENU_HOVER_OPEN_MS = 80;
const MENU_HOVER_CLOSE_MS = 200;

const ACTIVE_TINT = "color-mix(in srgb, var(--brand) 8%, transparent)";

/** nav-01: one desktop nav group — a WAI-ARIA menu button + its menu (or a plain link when `single`). */
function DesktopNavGroup({
  group,
  open,
  isActiveGroup,
  activeItemHref,
  onOpen,
  onClose,
  onToggle,
}: {
  group: VisibleGroup;
  open: boolean;
  isActiveGroup: boolean;
  activeItemHref: string | null;
  onOpen: () => void;
  onClose: () => void;
  onToggle: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusFirstOnOpen = useRef<"first" | null>(null);
  // home-01: a click "pins" the open menu — moving the mouse away no longer closes it; the next click does.
  // Hover-opened menus start unpinned, so the first click on the button pins instead of closing.
  const pinned = useRef(false);
  useEffect(() => {
    if (!open) pinned.current = false;
  }, [open]);

  const clearTimers = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openTimer.current = closeTimer.current = null;
  };
  useEffect(() => clearTimers, []);

  // Keyboard open → focus the first item once the menu is shown.
  useEffect(() => {
    if (open && focusFirstOnOpen.current) {
      focusFirstOnOpen.current = null;
      menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }, [open]);

  const baseClass = [
    "inline-flex items-center gap-1 px-3 md:max-lg:px-1 py-1.5 text-[13px] font-medium rounded-lg whitespace-nowrap min-h-[36px] no-underline transition-colors border-0 cursor-pointer",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-1",
  ].join(" ");

  if (group.single) {
    const item = group.items[0];
    const active = activeItemHref === item.href;
    return (
      <a
        href={item.href}
        className={[baseClass, active ? "text-[var(--brand)] font-semibold" : "text-muted hover:text-text hover:bg-[var(--ghost-bg)]"].join(" ")}
        style={active ? { background: ACTIVE_TINT, boxShadow: "inset 0 -2px 0 var(--brand)" } : undefined}
        aria-current={active ? "page" : undefined}
      >
        {item.label}
      </a>
    );
  }

  const menuId = `platform-nav-menu-${group.id}`;
  const buttonId = `platform-nav-button-${group.id}`;
  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  return (
    <div
      className="relative"
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
        if (!open && !openTimer.current) {
          openTimer.current = setTimeout(() => { openTimer.current = null; pinned.current = false; onOpen(); }, MENU_HOVER_OPEN_MS);
        }
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        if (openTimer.current) { clearTimeout(openTimer.current); openTimer.current = null; }
        if (pinned.current) return; // home-01: a clicked (pinned) menu stays open
        if (open && !closeTimer.current) {
          closeTimer.current = setTimeout(() => { closeTimer.current = null; onClose(); }, MENU_HOVER_CLOSE_MS);
        }
      }}
      onBlur={(e) => {
        // Tab out of the button + menu closes it.
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) onClose();
      }}
    >
      <button
        ref={buttonRef}
        id={buttonId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          clearTimers();
          // home-01: open + not pinned (hover-opened) → pin it; otherwise toggle. A click that opens it pins it too.
          if (open && !pinned.current) { pinned.current = true; return; }
          if (!open) pinned.current = true;
          onToggle();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
            e.preventDefault();
            clearTimers();
            if (open) items()[0]?.focus();
            else { focusFirstOnOpen.current = "first"; onOpen(); }
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            onClose();
          }
        }}
        className={[
          baseClass,
          isActiveGroup ? "text-[var(--brand)] font-semibold" : "text-muted hover:text-text hover:bg-[var(--ghost-bg)] bg-transparent",
          open && !isActiveGroup ? "text-text bg-[var(--ghost-bg)]" : "",
        ].join(" ")}
        style={isActiveGroup ? { background: ACTIVE_TINT, boxShadow: "inset 0 -2px 0 var(--brand)" } : undefined}
      >
        {group.label}
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={["transition-transform motion-reduce:transition-none", open ? "rotate-180" : ""].join(" ")}
        />
      </button>
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-labelledby={buttonId}
        hidden={!open}
        onKeyDown={(e) => {
          const list = items();
          const i = list.indexOf(document.activeElement as HTMLElement);
          let next: number | null = null;
          if (e.key === "ArrowDown") next = (i + 1) % list.length;
          else if (e.key === "ArrowUp") next = (i - 1 + list.length) % list.length;
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = list.length - 1;
          else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            buttonRef.current?.focus();
            return;
          }
          if (next !== null) {
            e.preventDefault();
            list[next]?.focus();
          }
        }}
        className="absolute left-0 top-full mt-1 z-50 min-w-[220px] p-2 bg-surface border border-[var(--line)] rounded-xl"
        style={{ boxShadow: "var(--shadow-md)" }}
      >
        {group.items.map((item) => {
          const active = activeItemHref === item.href;
          return (
            <a
              key={item.href}
              href={item.href}
              role="menuitem"
              tabIndex={-1}
              aria-current={active ? "page" : undefined}
              className={[
                "flex flex-col justify-center px-3 min-h-[40px] rounded-lg text-[13px] no-underline whitespace-nowrap transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus:bg-[var(--ghost-bg)]",
                active ? "text-[var(--brand)] font-semibold" : "text-text font-medium hover:bg-[var(--ghost-bg)]",
              ].join(" ")}
              style={active ? { background: ACTIVE_TINT } : undefined}
            >
              <span>{item.label}</span>
              {item.desc && <span className="text-[11px] font-normal text-muted leading-tight pb-1">{item.desc}</span>}
            </a>
          );
        })}
      </div>
    </div>
  );
}

interface PlatformHeaderProps {
  title?: string;
  userName: string;
  isAdmin: boolean;
  permissions: Record<string, { view?: boolean; edit?: boolean }>;
  currentPath?: string;
  /**
   * Overlay the nav instead of taking layout space: hidden by default, reveals on
   * pointer/touch/key interaction or focus, auto-hides after `NAV_AUTO_HIDE_IDLE_MS` idle.
   * Schedule board ONLY — every other caller omits this and keeps the normal in-flow nav.
   */
  autoHide?: boolean;
  /** Where the logo links. Defaults to "/v2/" (the platform home, home-01; trailing slash because the worker route
   * is /v2/* — a bare /v2 is served by Pages). Carrier view passes "/v2/carrier". */
  homeHref?: string;
}

export default function PlatformHeader({
  title = "Cutting · v2",
  userName,
  isAdmin,
  permissions,
  currentPath = "/v2/cutting",
  autoHide = false,
  homeHref = "/v2/",
}: PlatformHeaderProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [revealed, setRevealed] = useState(!autoHide);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [signOutGate, setSignOutGate] = useState<{
    open: boolean;
    sessions: OpenSession[];
    busy: boolean;
  }>({ open: false, sessions: [], busy: false });

  // nav-01: the one open desktop group menu (only one at a time). The ref lets the autoHide idle timer
  // see it: while a menu is open the header stays revealed.
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const openGroupRef = useRef<string | null>(null);
  openGroupRef.current = openGroupId;
  const desktopNavRef = useRef<HTMLDivElement>(null);
  // home-02: the header language menu (own state + own outside-click, see HeaderLangMenu). Also holds autoHide open.
  const [langOpen, setLangOpen] = useState(false);
  const langOpenRef = useRef(false);
  langOpenRef.current = langOpen;

  const reveal = useCallback(() => {
    setRevealed(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      if (!openGroupRef.current && !langOpenRef.current) setRevealed(false);
    }, NAV_AUTO_HIDE_IDLE_MS);
  }, []);

  // nav-01: closing a menu restarts the idle timer (autoHide), so the header hides after the usual idle.
  useEffect(() => {
    if (autoHide && openGroupId === null && !langOpen && revealed) reveal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openGroupId, langOpen]);

  // nav-01: click/tap outside the desktop nav closes the open menu (menus, not modals — scope doc).
  useEffect(() => {
    if (!openGroupId) return;
    const onDown = (e: PointerEvent) => {
      if (!desktopNavRef.current?.contains(e.target as Node)) setOpenGroupId(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [openGroupId]);

  useEffect(() => {
    if (!autoHide) return;
    window.addEventListener("pointermove", reveal);
    window.addEventListener("keydown", reveal);
    window.addEventListener("touchstart", reveal, { passive: true });
    return () => {
      window.removeEventListener("pointermove", reveal);
      window.removeEventListener("keydown", reveal);
      window.removeEventListener("touchstart", reveal);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [autoHide, reveal]);

  const groups = visibleGroups(isAdmin, permissions);
  // nav-01: highlight from the real route when it names a nav item (several pages pass their parent path,
  // e.g. the Marina pages pass "/v2/qc"); otherwise the caller's currentPath, as before. usePathname() has
  // no basePath, so "/v2" is put back.
  const routePath = usePathname();
  const realPath = routePath ? "/v2" + (routePath === "/" ? "" : routePath) : null;
  const navPath = realPath && activeHref(realPath) ? realPath : currentPath;
  const activeItemHref = activeHref(navPath);
  const activeGroupId = activeGroup(navPath);
  const showAdmin = canSeeItem(ADMIN_ITEM, isAdmin, permissions);
  // chat-03: the chat unread badge, for users who can see the Chat nav item. Not on /v2/chat itself (its tabs
  // carry the counts) and never on autoHide wall TVs.
  const chatItem = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.href === "/v2/chat");
  const onChatPage = activeHref(navPath) === "/v2/chat";
  const showChat = !autoHide && !onChatPage && !!chatItem && canSeeItem(chatItem, isAdmin, permissions);
  const adminActive = activeItemHref === ADMIN_ITEM.href;

  // Mobile drawer: the group containing the current page starts expanded, the others collapsed.
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(
    () => new Set(activeGroupId ? [activeGroupId] : [])
  );
  const toggleExpanded = (id: string) =>
    setExpandedGroups((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const canSeeCutting = isAdmin || !!permissions["manufacturing.cutting"]?.view;

  async function performSignOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore — redirect regardless so sign-out always completes
    }
    window.location.href = "/login.html";
  }

  // Gate: if the operator has an open cutting session, let them choose to stop it (and
  // record final quantities) before signing out, or sign out and leave it open. Any
  // failure in the check itself (no permission, network error, bad response) must never
  // block sign-out — it just falls through to performSignOut() same as before.
  async function handleSignOut(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault();
    if (canSeeCutting) {
      try {
        const res = await fetch("/v2/api/cutting/my-session");
        if (res.ok) {
          const data = await res.json();
          if (data?.ok && Array.isArray(data.sessions) && data.sessions.length > 0) {
            setSignOutGate({ open: true, sessions: data.sessions, busy: false });
            return;
          }
        }
      } catch {
        // fall through — never block sign-out on this check
      }
    }
    await performSignOut();
  }

  async function handleSignOutWithoutStopping() {
    setSignOutGate((g) => ({ ...g, busy: true }));
    await performSignOut();
  }

  async function handleConfirmStopped(qtyBySession: Record<string, number>) {
    setSignOutGate((g) => ({ ...g, busy: true }));
    await Promise.allSettled(
      signOutGate.sessions.map((s) =>
        fetch("/v2/api/cutting/clock-out", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: s.session_id,
            handoff_note: "Signed out",
            qty_done_delta: qtyBySession[s.session_id] ?? 0,
          }),
        })
      )
    );
    await performSignOut();
  }

  return (
    <>
      {autoHide && (
        <button
          type="button"
          onClick={reveal}
          onPointerEnter={reveal}
          onFocus={reveal}
          aria-label="Show navigation"
          aria-hidden={revealed}
          tabIndex={revealed ? -1 : 0}
          className={[
            "fixed inset-x-0 top-0 z-50 h-11 flex items-start justify-center pt-1 bg-transparent border-0 cursor-pointer focus-visible:outline-none",
            revealed ? "pointer-events-none" : "pointer-events-auto",
          ].join(" ")}
        >
          <span
            aria-hidden="true"
            className="h-1 w-14 rounded-full bg-[var(--line)] opacity-60"
          />
        </button>
      )}
      <header
        onFocus={autoHide ? reveal : undefined}
        className={[
          "shrink-0 bg-surface border-b border-[var(--line)]",
          autoHide
            ? [
                "fixed inset-x-0 top-0 z-40 transition-transform duration-300 ease-out",
                "motion-reduce:transition-none focus-within:translate-y-0",
                revealed ? "translate-y-0" : "-translate-y-full",
              ].join(" ")
            : "",
        ].join(" ")}
      >
      {/* Main nav row */}
      <div className="flex items-center px-3 min-h-[48px] gap-1">
        {/* Logo — plain <a> + <img>: basePath does NOT prefix these, which is correct for /logo/xpanda.png served by the legacy app on the same host */}
        <a
          href={homeHref}
          aria-label="xPanda Operations Platform"
          className="inline-flex items-center shrink-0 pr-2"
        >
          <img src="/logo/xpanda.png" alt="xPanda" height={30} className="h-[30px] w-auto block" />
        </a>

        {/* Desktop nav links (hidden below md) */}
        {/* nav-01: grouped dropdowns. No overflow-x-auto here — it would clip the menus. */}
        <nav aria-label="Main" ref={desktopNavRef} className="hidden md:flex items-center flex-1 gap-0.5">
          {groups.map((g) => (
            <DesktopNavGroup
              key={g.id}
              group={g}
              open={openGroupId === g.id}
              isActiveGroup={activeGroupId === g.id}
              activeItemHref={activeItemHref}
              onOpen={() => setOpenGroupId(g.id)}
              onClose={() => setOpenGroupId((cur) => (cur === g.id ? null : cur))}
              onToggle={() => setOpenGroupId((cur) => (cur === g.id ? null : g.id))}
            />
          ))}
        </nav>

        {/* Mobile flex spacer */}
        <div className="flex-1 md:hidden" />

        {/* Notification bell — the shared legacy bell (notif-bell-01), one instance at every width */}
        {showChat && <ChatUnreadButton className="shrink-0" />}
        <NotificationBell className="shrink-0 mx-1" />

        {/* Mobile hamburger (hidden on md+) */}
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          aria-label={drawerOpen ? "Close menu" : "Open menu"}
          aria-expanded={drawerOpen}
          aria-controls="platform-nav-drawer"
          className="md:hidden inline-flex items-center justify-center w-[44px] h-[44px] rounded-lg border border-[var(--line)] bg-transparent text-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        >
          {drawerOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
        </button>

        {/* Desktop right actions (hidden below md) */}
        <div className="hidden md:flex items-center gap-1 lg:gap-2 shrink-0">
          {showAdmin && (
            <a
              href={ADMIN_ITEM.href}
              aria-label="Admin"
              title="Admin"
              aria-current={adminActive ? "page" : undefined}
              className={[
                "inline-flex items-center justify-center w-9 h-9 rounded-lg no-underline transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-1",
                adminActive ? "text-[var(--brand)]" : "text-muted hover:text-text hover:bg-[var(--ghost-bg)]",
              ].join(" ")}
              style={adminActive ? { background: ACTIVE_TINT, boxShadow: "inset 0 -2px 0 var(--brand)" } : undefined}
            >
              <Settings size={18} aria-hidden="true" />
            </a>
          )}
          {/* nav-01: hidden md→lg so the five groups + right cluster fit at 768 whatever the name's length */}
          <span className="text-xs font-mono tabular-nums text-muted md:max-lg:hidden">{userName}</span>
          {/* account-pw-01 / acct-01: self-service page, now v2 (/v2/account/password). Plain <a> with the full path,
              like the other header links (basePath is not applied to <a>). */}
          <a
            href="/v2/account/password"
            className="text-xs font-semibold text-muted no-underline hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
          >
            Change password
          </a>
          <a
            href="/login.html"
            onClick={handleSignOut}
            className="text-xs font-semibold text-[var(--brand)] no-underline hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
          >
            Sign Out
          </a>
          <HeaderLangMenu open={langOpen} onOpenChange={setLangOpen} />
          <ThemeToggle />
        </div>

        {/* Mobile: ThemeToggle always visible */}
        <ThemeToggle className="md:hidden" />
      </div>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div
          id="platform-nav-drawer"
          className="md:hidden flex flex-col border-t border-[var(--line)] bg-surface"
        >
          {/* nav-01: groups as accordions; single-item groups and Admin are plain links. */}
          {(() => {
            const drawerLink = (href: string, label: string, indent: boolean) => {
              const active = activeItemHref === href;
              return (
                <a
                  key={href}
                  href={href}
                  onClick={() => setDrawerOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "flex items-center min-h-[44px] w-full text-[13px] font-medium no-underline transition-colors",
                    indent ? "pl-8 pr-4" : "px-4",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]",
                    active
                      ? "text-[var(--brand)] font-semibold"
                      : "text-muted hover:text-text hover:bg-[var(--ghost-bg)]",
                  ].join(" ")}
                  style={active ? { background: ACTIVE_TINT } : undefined}
                >
                  {label}
                </a>
              );
            };
            return (
              <>
                {groups.map((g) => {
                  if (g.single) return drawerLink(g.items[0].href, g.items[0].label, false);
                  const expanded = expandedGroups.has(g.id);
                  const isActiveGroup = activeGroupId === g.id;
                  const panelId = `platform-drawer-group-${g.id}`;
                  return (
                    <div key={g.id}>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={panelId}
                        onClick={() => toggleExpanded(g.id)}
                        className={[
                          "flex items-center justify-between px-4 min-h-[52px] w-full text-[13px] border-0 cursor-pointer text-left bg-transparent transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]",
                          isActiveGroup ? "text-[var(--brand)] font-semibold" : "text-text font-medium hover:bg-[var(--ghost-bg)]",
                        ].join(" ")}
                      >
                        {g.label}
                        <ChevronDown
                          size={16}
                          aria-hidden="true"
                          className={["transition-transform motion-reduce:transition-none", expanded ? "rotate-180" : ""].join(" ")}
                        />
                      </button>
                      <div id={panelId} hidden={!expanded}>
                        {g.items.map((i) => drawerLink(i.href, i.label, true))}
                      </div>
                    </div>
                  );
                })}
                {showAdmin && drawerLink(ADMIN_ITEM.href, ADMIN_ITEM.label, false)}
              </>
            );
          })()}
          <div className="flex items-center gap-3 px-4 py-3 border-t border-[var(--line)]">
            <span className="text-xs font-mono tabular-nums text-muted">{userName}</span>
            <a
              href="/v2/account/password"
              className="text-xs font-semibold text-muted no-underline hover:opacity-80"
            >
              Change password
            </a>
            <a
              href="/login.html"
              onClick={handleSignOut}
              className="text-xs font-semibold text-[var(--brand)] no-underline hover:opacity-80"
            >
              Sign Out
            </a>
          </div>
          <LangSegmented />
        </div>
      )}

      {/* Page title strip */}
      <div className="px-4 h-9 flex items-center border-t border-[var(--line)] bg-[var(--surface-2)]">
        <h1 className="text-sm font-semibold text-text tracking-tight">{title}</h1>
      </div>
      </header>

      <SignOutSessionModal
        isOpen={signOutGate.open}
        sessions={signOutGate.sessions}
        busy={signOutGate.busy}
        onCancel={() => setSignOutGate({ open: false, sessions: [], busy: false })}
        onSignOutWithoutStopping={handleSignOutWithoutStopping}
        onConfirmStopped={handleConfirmStopped}
      />
    </>
  );
}
