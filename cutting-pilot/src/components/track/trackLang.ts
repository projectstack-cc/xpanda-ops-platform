"use client";
// src/components/track/trackLang.ts — trk-02
// The track page's language: the visitor's pick (the shared LANG_STORAGE_KEY, so it carries across v2), else the
// browser language (es* → es, ht* / fr-HT → ht, else en). LangProvider only knows the stored pick, and storing the
// browser default would turn it into a "pick", so this hook resolves it locally; strings are lib/i18n.ts `track.*`.
import { useCallback, useEffect, useState } from "react";
import { LANG_STORAGE_KEY, translate, type Lang } from "@/lib/i18n";

export function detectLang(navLang: string | null | undefined): Lang {
  const l = (navLang || "").toLowerCase();
  if (l.startsWith("es")) return "es";
  if (l.startsWith("ht") || l === "fr-ht") return "ht";
  return "en";
}

function storedLang(): Lang | null {
  try {
    const v = localStorage.getItem(LANG_STORAGE_KEY);
    return v === "en" || v === "es" || v === "ht" ? v : null;
  } catch {
    return null;
  }
}

export type TFn = (key: string, vars?: Record<string, string | number>) => string;

export function useTrackLang(): { lang: Lang; t: TFn; pick: (l: Lang) => void } {
  const [lang, setLang] = useState<Lang>("en");
  useEffect(() => {
    const l = storedLang() ?? detectLang(navigator.languages?.[0] ?? navigator.language);
    setLang(l);
    document.documentElement.lang = l;
  }, []);
  const pick = useCallback((l: Lang) => {
    setLang(l);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
    document.documentElement.lang = l;
    document.dispatchEvent(new Event("xpanda:langchange"));
  }, []);
  const t = useCallback<TFn>(
    (key, vars) => {
      let s = translate(lang, key);
      if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
      return s;
    },
    [lang]
  );
  return { lang, t, pick };
}
