"use client";
// src/components/HeaderLangMenu.tsx — home-02
// The header's language picker (PlatformHeader). Desktop: a 36 px menu button (globe + EN/ES/HT + chevron) whose
// menu lists the three languages in their own language, the current one checked. nav-01 menu-button behaviour:
// click/tap toggles, ArrowDown/Enter/Space open and focus the checked item, arrows/Home/End move, Escape closes and
// refocuses the button, an outside pointerdown or tabbing out closes it. Never opens on hover. Controlled (`open` /
// `onOpenChange`) so PlatformHeader's autoHide keeps the header revealed while it is open.
// Between md and lg the button is globe-only (the code + chevron would push an admin's header past 768).
// Mobile drawer: LangSegmented, a 44 px three-way segmented control. Both write through chooseLang (same store as
// every LangSelect: localStorage xpanda_lang + the xpanda:langchange event).
import { useEffect, useRef } from "react";
import { Check, ChevronDown, Globe } from "lucide-react";
import { useLang } from "@/components/lang";
import { chooseLang } from "@/components/LangSelect";
import { LANGS, type Lang } from "@/lib/i18n";

/** Each language named in itself (never translated). */
export const LANG_NATIVE: Record<Lang, string> = { en: "English", es: "Español", ht: "Kreyòl Ayisyen" };

const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus-visible:ring-offset-1";

export function HeaderLangMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { lang, t } = useLang();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusOnOpen = useRef(false);

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);

  // Outside pointerdown closes (own container, so a press on the button itself doesn't close-then-reopen).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, onOpenChange]);

  // Keyboard open → focus the checked language.
  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      const list = items();
      (list.find((el) => el.getAttribute("aria-checked") === "true") ?? list[0])?.focus();
    }
  }, [open]);

  const pick = (l: Lang) => {
    chooseLang(l);
    onOpenChange(false);
    buttonRef.current?.focus();
  };

  return (
    <div
      ref={wrapRef}
      className="relative"
      onBlur={(e) => {
        if (open && !e.currentTarget.contains(e.relatedTarget as Node | null)) onOpenChange(false);
      }}
    >
      <button
        ref={buttonRef}
        id="platform-lang-button"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="platform-lang-menu"
        aria-label={`${t("home.language")}: ${LANG_NATIVE[lang]}`}
        data-testid="header-lang"
        onClick={() => onOpenChange(!open)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
            e.preventDefault();
            if (open) items()[0]?.focus();
            else { focusOnOpen.current = true; onOpenChange(true); }
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            onOpenChange(false);
          }
        }}
        className={[
          // md→lg: globe only (36 px square) so an admin's full nav + right cluster still fits at 768.
          "inline-flex items-center justify-center gap-1 h-9 px-2 md:max-lg:w-9 md:max-lg:px-0 rounded-lg border-0 cursor-pointer text-[13px] font-semibold transition-colors",
          open ? "text-text bg-[var(--ghost-bg)]" : "text-muted bg-transparent hover:text-text hover:bg-[var(--ghost-bg)]",
          RING,
        ].join(" ")}
      >
        <Globe size={16} aria-hidden="true" />
        <span className="font-mono tabular-nums md:max-lg:hidden">{lang.toUpperCase()}</span>
        <ChevronDown size={14} aria-hidden="true" className={["md:max-lg:hidden transition-transform motion-reduce:transition-none", open ? "rotate-180" : ""].join(" ")} />
      </button>
      <div
        ref={menuRef}
        id="platform-lang-menu"
        role="menu"
        aria-labelledby="platform-lang-button"
        hidden={!open}
        data-testid="header-lang-menu"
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
            onOpenChange(false);
            buttonRef.current?.focus();
            return;
          }
          if (next !== null) {
            e.preventDefault();
            list[next]?.focus();
          }
        }}
        className="absolute right-0 top-full mt-1 z-50 min-w-[200px] p-2 bg-surface border border-[var(--line)] rounded-xl"
        style={{ boxShadow: "var(--shadow-md)" }}
      >
        {LANGS.map((l) => {
          const on = l === lang;
          return (
            <button
              key={l}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              lang={l}
              tabIndex={-1}
              data-lang={l}
              onClick={() => pick(l)}
              className={[
                "flex items-center gap-2 w-full px-3 min-h-[40px] rounded-lg text-[13px] text-left border-0 cursor-pointer transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] focus:bg-[var(--ghost-bg)]",
                on ? "text-[var(--brand)] font-semibold bg-transparent" : "text-text font-medium bg-transparent hover:bg-[var(--ghost-bg)]",
              ].join(" ")}
            >
              <span className="w-4 shrink-0 inline-flex">{on && <Check size={16} aria-hidden="true" />}</span>
              <span className="flex-1">{LANG_NATIVE[l]}</span>
              <span className="font-mono text-[11px] text-muted">{l.toUpperCase()}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Mobile drawer: "Language" + a 44 px EN/ES/HT segmented control. */
export function LangSegmented() {
  const { lang, t } = useLang();
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2 border-t border-[var(--line)]" data-testid="drawer-lang">
      <span className="text-[13px] font-medium text-text">{t("home.language")}</span>
      <div role="group" aria-label={t("home.language")} className="inline-flex rounded-lg border border-[var(--line)] overflow-hidden">
        {LANGS.map((l, i) => {
          const on = l === lang;
          return (
            <button
              key={l}
              type="button"
              aria-pressed={on}
              aria-label={LANG_NATIVE[l]}
              data-lang={l}
              onClick={() => chooseLang(l)}
              className={[
                "min-h-[44px] min-w-[52px] px-3 text-[13px] font-semibold border-0 cursor-pointer",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)]",
                i > 0 ? "border-l border-[var(--line)]" : "",
                on ? "bg-[var(--primary-bg)] text-[var(--primary-text)]" : "bg-transparent text-text hover:bg-[var(--ghost-bg)]",
              ].join(" ")}
            >
              {l.toUpperCase()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
