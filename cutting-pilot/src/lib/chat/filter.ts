// src/lib/chat/filter.ts — chat-01
// Floor-chat word filter (EN/ES/HT). Pure: no DB, no clock.
// Effective list = (seed ∪ admin block) − admin allow. Build once with buildFilter, call per message.
import { CHAT_BODY_MAX } from "./constants";
import type { SeedTerm } from "./seedTerms";

export interface AdminTerm { term: string; lang: string; mode: "block" | "allow" }
export interface FilterResult { ok: boolean; matched: string[] }   // matched = canonical seed/admin terms hit (deduped)

// Zero-width / invisible characters (incl. soft hyphen, bidi controls, Hangul/Braille blanks).
const INVISIBLE_RE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u2800\u3164\uFEFF\uFFA0]/g;
// RegExp constructors: the project tsconfig has no ES2015+ target, which rejects /u literals.
const COMBINING_RE = new RegExp("\\p{M}", "gu");
const HAS_LETTER_RE = new RegExp("\\p{L}", "u");
const NON_LETTER_RE = new RegExp("[^\\p{L}]+", "u");
const RUN3_RE = new RegExp("(\\p{L})\\1{2,}", "gu");

const LEET: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b",
  "@": "a", "$": "s", "!": "i", "|": "i", "€": "e", "¡": "i",
};
const LEET_RE = /[0134578@$!|€¡]/g;

// Step 1: strip invisibles, lowercase, decompose and drop combining marks (é→e, ñ→n).
function fold(text: string): string {
  return text.replace(INVISIBLE_RE, "").toLowerCase().normalize("NFKD").replace(COMBINING_RE, "");
}

// Steps 2 + 4: look-alike map (only inside whitespace chunks that contain a letter, so
// "INV 4527" / "174/24" never change), then tokenize on non-letters.
function tokenize(folded: string, leet: boolean): string[] {
  const out: string[] = [];
  for (const chunk of folded.split(/\s+/)) {
    if (!chunk) continue;
    const mapped = leet && HAS_LETTER_RE.test(chunk) ? chunk.replace(LEET_RE, (c) => LEET[c] ?? c) : chunk;
    for (const t of mapped.split(NON_LETTER_RE)) if (t) out.push(t);
  }
  return out;
}

/** Normalized token stream (fold + look-alike map + tokenize), space-joined. Exported for the self-check. */
export function normalize(text: string): string {
  return tokenize(fold(String(text ?? "")), true).join(" ");
}

// Step 3: the token as-is, runs of 3+ collapsed to 1 (fuuuuck→fuck), and to 2 (asssss→ass).
function variants(t: string): string[] {
  const one = t.replace(RUN3_RE, "$1");
  if (one === t) return [t];
  const two = t.replace(RUN3_RE, "$1$1");
  return two === t ? [t, one] : [t, one, two];
}

// Split-letter join: any run of 2+ consecutive single-letter tokens becomes one token ("f u c k" → "fuck").
function joinSingles(tokens: string[]): string[] | null {
  const out: string[] = [];
  let run: string[] = [];
  let joined = false;
  const flush = () => {
    if (run.length >= 2) { out.push(run.join("")); joined = true; } else out.push(...run);
    run = [];
  };
  for (const t of tokens) {
    if (t.length === 1) run.push(t);
    else { flush(); out.push(t); }
  }
  flush();
  return joined ? out : null;
}

interface Phrase { canonical: string; tokens: string[] }

function termTokens(term: string): string[] {
  return tokenize(fold(String(term ?? "")), true);
}

export function buildFilter(seed: readonly SeedTerm[], admin: AdminTerm[]): (text: string) => FilterResult {
  const allow = new Set<string>();
  for (const a of admin ?? []) {
    if (a?.mode !== "allow") continue;
    const k = termTokens(a.term).join(" ");
    if (k) allow.add(k);
  }

  const single = new Map<string, string>();          // normalized token → canonical
  const phrases = new Map<string, Phrase[]>();         // first token → phrases
  const substrings: { needle: string; canonical: string }[] = [];

  const add = (canonical: string, substring: boolean) => {
    const toks = termTokens(canonical);
    if (!toks.length) return;
    const key = toks.join(" ");
    if (allow.has(key)) return;
    if (toks.length > 1) {
      const list = phrases.get(toks[0]) ?? [];
      list.push({ canonical, tokens: toks });
      phrases.set(toks[0], list);
    } else if (substring) {
      substrings.push({ needle: key, canonical });
    } else if (!single.has(key)) {
      single.set(key, canonical);
    }
  };
  for (const s of seed ?? []) add(s.term, s.substring === true);
  for (const a of admin ?? []) if (a?.mode === "block") add(a.term, false);   // admin terms: whole-token only

  const scan = (tokens: string[], hits: Set<string>) => {
    const vs = tokens.map(variants);
    for (let i = 0; i < vs.length; i++) {
      for (const v of vs[i]) {
        const s = single.get(v);
        if (s !== undefined) hits.add(s);
        for (const sub of substrings) if (v.includes(sub.needle)) hits.add(sub.canonical);
        const ps = phrases.get(v);
        if (!ps) continue;
        for (const p of ps) {
          let ok = i + p.tokens.length <= vs.length;
          for (let j = 1; ok && j < p.tokens.length; j++) ok = vs[i + j].includes(p.tokens[j]);
          if (ok) hits.add(p.canonical);
        }
      }
    }
  };

  return (text: string): FilterResult => {
    try {
      const folded = fold(String(text ?? ""));
      const hits = new Set<string>();
      for (const leet of [true, false]) {
        const toks = tokenize(folded, leet);
        if (!toks.length) continue;
        scan(toks, hits);
        const joined = joinSingles(toks);
        if (joined) scan(joined, hits);
      }
      return { ok: hits.size === 0, matched: Array.from(hits) };
    } catch {
      // Never throws. Fail open: a filter bug must not take floor chat down.
      return { ok: true, matched: [] };
    }
  };
}

export function validateBody(raw: unknown): { ok: true; body: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "Message must be text." };
  const body = raw
    .replace(INVISIBLE_RE, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n(?:[ \t]*\n){2,}/g, "\n\n")
    .trim();
  if (!body) return { ok: false, error: "Message is empty." };
  if (Array.from(body).length > CHAT_BODY_MAX) {
    return { ok: false, error: `Message is too long (max ${CHAT_BODY_MAX} characters).` };
  }
  return { ok: true, body };
}
