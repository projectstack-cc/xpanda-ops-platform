// src/lib/chat/filter.selfcheck.ts — chat-01
// Self-check for filter.ts. Run from cutting-pilot/:
//   npx tsx --tsconfig tsconfig.json src/lib/chat/filter.selfcheck.ts
// Exits 1 on any failure.
import { CHAT_BODY_MAX } from "./constants";
import { buildFilter, normalize, validateBody } from "./filter";
import { EN_SLURS, SEED_TERMS } from "./seedTerms";

const results: { name: string; pass: boolean; detail?: string }[] = [];
function eq(name: string, actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  results.push({ name, pass: a === e, detail: `got ${a}, expected ${e}` });
}

const filter = buildFilter(SEED_TERMS, [{ term: "testword", lang: "any", mode: "block" }]);
const blocks = (name: string, text: string, mustMatch?: string) => {
  const r = filter(text);
  const pass = !r.ok && (mustMatch === undefined || r.matched.includes(mustMatch));
  results.push({ name: `BLOCK ${name}`, pass, detail: JSON.stringify(r) });
};
const passes = (name: string, text: string, f = filter) => {
  const r = f(text);
  results.push({ name: `PASS ${name}`, pass: r.ok && r.matched.length === 0, detail: JSON.stringify(r) });
};

// ── normalize ──
eq("normalize: accents + case", normalize("Café ÑANDÚ Kreyòl"), "cafe nandu kreyol");
eq("normalize: leet only inside lettered tokens", normalize("sh1t INV 4527 174/24 50"), "shit inv");
eq("normalize: emoji-only → empty", normalize("👍🔥🙏"), "");

// ── must BLOCK ──
blocks("EN plain profanity", "this is shit", "shit");
blocks("ES plain profanity", "qué mierda", "mierd");
blocks("HT plain profanity", "kolangèt!", "kolangèt");
blocks("F U C K", "F U C K", "fuck");
blocks("f.u.c.k", "f.u.c.k", "fuck");
blocks("f-u-c-k", "f-u-c-k", "fuck");
blocks("fuuuuuck", "fuuuuuck", "fuck");
blocks("sh1t", "sh1t", "shit");
blocks("$hit", "$hit", "shit");
blocks("@ss (ass is a whole-token seed)", "you @ss", "ass");
blocks("fu<ZWSP>ck", "fu\u200Bck", "fuck");
blocks("ES accented", "cabrón", "cabrón");
blocks("ES unaccented", "cabron", "cabrón");
blocks("ES phrase across punctuation", "hijo, de puta", "hijo de puta");
blocks("EN threat", "I'll kill you", "kill you");
blocks("EN threat: kill yourself", "go kill yourself", "kill yourself");
blocks("EN threat: kys", "kys", "kys");
blocks("ES threat", "te voy a matar", "te voy a matar");
blocks("HT threat", "m ap touye w", "touye w");
blocks("trailing punctuation", "fuck!", "fuck");
blocks("admin block term", "this is a testword here", "testword");
for (const [cat, list] of Object.entries(EN_SLURS)) {
  const t = list[0];
  results.push({ name: `seed: EN ${cat} sample is in SEED_TERMS`, pass: SEED_TERMS.some((s) => s.term === t.term && s.lang === "en") });
  blocks(`EN slur (${cat})`, `you ${t.term}`, t.term);
}
const enSeed = SEED_TERMS.filter((s) => s.lang === "en");
const esSeed = SEED_TERMS.filter((s) => s.lang === "es");
const htSeed = SEED_TERMS.filter((s) => s.lang === "ht");
results.push({ name: "seed: all three languages present", pass: enSeed.length > 0 && esSeed.length > 0 && htSeed.length > 0 });
// every seed term must block itself
for (const s of SEED_TERMS) {
  const r = filter(s.term);
  if (r.ok) results.push({ name: `seed self-block: ${s.lang} #${SEED_TERMS.indexOf(s)}`, pass: false, detail: JSON.stringify(r) });
}

// ── must PASS ──
for (const w of ["class", "assistant", "passenger", "Scunthorpe", "cocktail", "Dickinson", "analysis", "shitake"]) passes(w, w);
for (const w of ["pendiente", "concha", "coger", "cola", "papaya", "bicho"]) passes(w, w);
passes("floor: INV line", "INV 4527 needs 6 chunks 174/24 (82/82)");
passes("floor: Blue Line", "Blue Line down 10 min");
passes("floor: @Kevin", "@Kevin trailer 3 ready");
passes("floor: ES", "Pon los conos en la cola del camión, ya voy a coger el pedido pendiente");
passes("floor: HT", "M ap vini kounye a, kamyon an pare");
passes("emoji-only", "👍🔥🙏");
passes("empty", "");
passes("kill your engine (not 'kill you')", "kill your engine before loading");
passes("chat-02: I'll kill the power", "I'll kill the power to line 3");
passes("chat-02: I will kill the saw", "I will kill the saw at 2");
const allowShit = buildFilter(SEED_TERMS, [{ term: "shit", lang: "en", mode: "allow" }]);
passes("admin allow removes seed term", "shit", allowShit);
results.push({ name: "admin allow leaves other terms", pass: !allowShit("bullshit").ok });
const allowAndBlock = buildFilter(SEED_TERMS, [{ term: "testword", lang: "any", mode: "block" }, { term: "TestWord", lang: "any", mode: "allow" }]);
passes("admin allow beats admin block", "testword", allowAndBlock);
eq("never throws on non-string", (filter as (t: unknown) => unknown)(undefined), { ok: true, matched: [] });

// ── validateBody ──
const rej = (name: string, v: unknown) => { const r = validateBody(v); results.push({ name: `body rejects: ${name}`, pass: r.ok === false, detail: JSON.stringify(r) }); };
rej("empty", "");
rej("whitespace-only", "   \n\t  ");
rej("zero-width-only", "\u200B\u200C\u200D\uFEFF");
rej(`${CHAT_BODY_MAX + 1} chars`, "x".repeat(CHAT_BODY_MAX + 1));
rej("non-string", 42);
eq(`body: ${CHAT_BODY_MAX} chars ok`, validateBody("x".repeat(CHAT_BODY_MAX)).ok, true);
eq("body: zero-width stripped before length", validateBody("x".repeat(CHAT_BODY_MAX) + "\u200B\u200B").ok, true);
eq("body: trims", validateBody("  hi  "), { ok: true, body: "hi" });
eq("body: 3+ newlines → 2", validateBody("a\n\n\n\n\nb"), { ok: true, body: "a\n\nb" });
eq("body: blank-ish lines collapse", validateBody("a\n \n\t\n\nb"), { ok: true, body: "a\n\nb" });
eq("body: 2 newlines kept", validateBody("a\n\nb"), { ok: true, body: "a\n\nb" });
eq("body: CRLF", validateBody("a\r\n\r\n\r\nb"), { ok: true, body: "a\n\nb" });

// ── performance ──
const words = "INV 4527 needs 6 chunks 174/24 (82/82) Blue Line down 10 min @Kevin trailer 3 ready, pon los conos en la cola ";
const msg = words.repeat(10).slice(0, CHAT_BODY_MAX);
const N = 200;
filter(msg);
const t0 = performance.now();
for (let i = 0; i < N; i++) filter(msg);
const avg = (performance.now() - t0) / N;
console.log(`perf: ${msg.length}-char message, ${SEED_TERMS.length} seed terms, avg ${avg.toFixed(3)} ms over ${N} runs`);
results.push({ name: "perf: < 5 ms average", pass: avg < 5, detail: `${avg.toFixed(3)} ms` });

const failed = results.filter((r) => !r.pass);
for (const f of failed) console.log(`FAIL ${f.name}: ${f.detail}`);
console.log(`chat filter selfcheck: ${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
