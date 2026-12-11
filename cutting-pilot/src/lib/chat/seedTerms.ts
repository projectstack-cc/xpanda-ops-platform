// src/lib/chat/seedTerms.ts — chat-01
// HT list is machine-assembled — needs native-speaker review (BACKLOG).
//
// Built-in floor-chat filter terms. Data only: matching lives in filter.ts.
// Admin edits live in chat_filter_terms (mode 'block' adds, mode 'allow' un-blocks a seed term).
// Default is whole-token matching; multi-word entries match as phrases.
// substring: true only for long, unambiguous roots that never occur inside ordinary words.
//
// Deliberately NOT seeded (ambiguous across ES varieties):
//   concha, coger, pico, bicho, papaya, cola, huevo, leche, paja, polla,
//   pato, pargo, mayate, tortillera, cuero, zorra, perra, panocha, pito, mamada, mamón,
//   joder, jodido, chucha, toto, teta, pajero, prieto, mojado
// Not seeded: collide with an ordinary word once accents are folded: coño (cono)
// Not seeded (HT, ordinary words too): chat, koke, konyen, bourik, kochon, kokobe, kaka, bouda
// Not seeded (EN, ordinary words too): coon, cracker, hoe, prick, spook, jap, queer

export interface SeedTerm { term: string; lang: "en" | "es" | "ht"; substring?: boolean }

// EN slurs by protected category (also used by filter.selfcheck.ts to pick one term per category).
export const EN_SLURS = {
  race: [
    { term: "nigger", lang: "en", substring: true },
    { term: "nigga", lang: "en" }, { term: "niggas", lang: "en" },
    { term: "chink", lang: "en" }, { term: "chinks", lang: "en" },
    { term: "gook", lang: "en" }, { term: "gooks", lang: "en" },
    { term: "spic", lang: "en" }, { term: "spics", lang: "en" },
    { term: "beaner", lang: "en" }, { term: "beaners", lang: "en" },
    { term: "jigaboo", lang: "en" }, { term: "porch monkey", lang: "en" },
    { term: "zipperhead", lang: "en" }, { term: "honky", lang: "en" },
    { term: "redskin", lang: "en" }, { term: "redskins", lang: "en" },
    { term: "dothead", lang: "en" }, { term: "camel jockey", lang: "en" },
  ],
  nationality: [
    { term: "wetback", lang: "en" }, { term: "wetbacks", lang: "en" },
    { term: "paki", lang: "en" }, { term: "pakis", lang: "en" },
    { term: "chinaman", lang: "en" },
    { term: "wop", lang: "en" }, { term: "wops", lang: "en" },
    { term: "dago", lang: "en" }, { term: "dagos", lang: "en" },
    { term: "kraut", lang: "en" }, { term: "krauts", lang: "en" },
  ],
  sexualOrientation: [
    { term: "faggot", lang: "en", substring: true },
    { term: "fag", lang: "en" }, { term: "fags", lang: "en" },
    { term: "dyke", lang: "en" }, { term: "dykes", lang: "en" },
    { term: "homo", lang: "en" }, { term: "homos", lang: "en" },
    { term: "lesbo", lang: "en" }, { term: "fudgepacker", lang: "en" },
  ],
  genderIdentity: [
    { term: "tranny", lang: "en" }, { term: "trannies", lang: "en" },
    { term: "shemale", lang: "en" }, { term: "shemales", lang: "en" },
    { term: "heshe", lang: "en" }, { term: "ladyboy", lang: "en" },
  ],
  disability: [
    { term: "retard", lang: "en" }, { term: "retards", lang: "en" }, { term: "retarded", lang: "en" },
    { term: "tard", lang: "en" }, { term: "spaz", lang: "en" },
    { term: "mongoloid", lang: "en" },
  ],
  religion: [
    { term: "kike", lang: "en" }, { term: "kikes", lang: "en" },
    { term: "hymie", lang: "en" }, { term: "heeb", lang: "en" },
    { term: "muzzie", lang: "en" }, { term: "muzzies", lang: "en" },
    { term: "raghead", lang: "en" }, { term: "towelhead", lang: "en" },
    { term: "christ killer", lang: "en" },
  ],
} as const satisfies Record<string, readonly SeedTerm[]>;

const EN: readonly SeedTerm[] = [
  // profanity
  { term: "fuck", lang: "en", substring: true },
  { term: "shit", lang: "en" }, { term: "shits", lang: "en" }, { term: "shitty", lang: "en" },
  { term: "shitting", lang: "en" }, { term: "shithead", lang: "en" }, { term: "shithole", lang: "en" },
  { term: "shitbag", lang: "en" }, { term: "bullshit", lang: "en" }, { term: "horseshit", lang: "en" },
  { term: "bitch", lang: "en" }, { term: "bitches", lang: "en" }, { term: "bitchy", lang: "en" },
  { term: "bitching", lang: "en" }, { term: "biatch", lang: "en" },
  { term: "bastard", lang: "en" }, { term: "bastards", lang: "en" },
  { term: "asshole", lang: "en", substring: true },
  { term: "ass", lang: "en" }, { term: "piss off", lang: "en" },
  // sexual / anatomical
  { term: "cunt", lang: "en" }, { term: "cunts", lang: "en" },
  { term: "twat", lang: "en" }, { term: "twats", lang: "en" },
  { term: "dick", lang: "en" }, { term: "dicks", lang: "en" }, { term: "dickhead", lang: "en" },
  { term: "cock", lang: "en" }, { term: "cocks", lang: "en" },
  { term: "cocksuck", lang: "en", substring: true },
  { term: "pussy", lang: "en" }, { term: "pussies", lang: "en" },
  { term: "tits", lang: "en" }, { term: "titties", lang: "en" }, { term: "boobs", lang: "en" },
  { term: "cum", lang: "en" }, { term: "jizz", lang: "en" }, { term: "dildo", lang: "en" },
  { term: "blowjob", lang: "en" }, { term: "handjob", lang: "en" },
  { term: "jerkoff", lang: "en" }, { term: "jerk off", lang: "en" }, { term: "wanker", lang: "en" },
  { term: "slut", lang: "en" }, { term: "sluts", lang: "en" },
  { term: "whore", lang: "en" }, { term: "whores", lang: "en" }, { term: "skank", lang: "en" },
  { term: "nutsack", lang: "en" }, { term: "ballsack", lang: "en" },
  // slurs
  ...EN_SLURS.race, ...EN_SLURS.nationality, ...EN_SLURS.sexualOrientation,
  ...EN_SLURS.genderIdentity, ...EN_SLURS.disability, ...EN_SLURS.religion,
  // insults
  { term: "dumbass", lang: "en" }, { term: "jackass", lang: "en" }, { term: "dipshit", lang: "en" },
  { term: "douchebag", lang: "en" }, { term: "scumbag", lang: "en" },
  { term: "moron", lang: "en" }, { term: "imbecile", lang: "en" },
  // threats
  { term: "kill you", lang: "en" }, { term: "i'll kill", lang: "en" }, { term: "ill kill", lang: "en" },
  { term: "i will kill", lang: "en" }, { term: "kill yourself", lang: "en" }, { term: "kys", lang: "en" },
  { term: "shoot you", lang: "en" }, { term: "i'll shoot", lang: "en" }, { term: "ill shoot", lang: "en" },
  { term: "stab you", lang: "en" }, { term: "slit your throat", lang: "en" },
  { term: "you're dead", lang: "en" }, { term: "youre dead", lang: "en" }, { term: "ur dead", lang: "en" },
  { term: "put a bullet in", lang: "en" }, { term: "blow your head off", lang: "en" },
  { term: "shoot this place up", lang: "en" }, { term: "shoot up this place", lang: "en" },
  { term: "bring a gun", lang: "en" },
];

const ES: readonly SeedTerm[] = [
  // profanity
  { term: "mierd", lang: "es", substring: true },
  { term: "puta", lang: "es" }, { term: "putas", lang: "es" }, { term: "putita", lang: "es" },
  { term: "hijo de puta", lang: "es" }, { term: "hija de puta", lang: "es" },
  { term: "hijueput", lang: "es", substring: true }, { term: "hijoputa", lang: "es" }, { term: "hdp", lang: "es" },
  { term: "hijo de perra", lang: "es" }, { term: "hija de perra", lang: "es" },
  { term: "me cago en", lang: "es" }, { term: "carajo", lang: "es" },
  { term: "jódete", lang: "es" }, { term: "puñeta", lang: "es" }, { term: "puñetero", lang: "es" },
  { term: "chingar", lang: "es" }, { term: "chinga", lang: "es" }, { term: "chingas", lang: "es" },
  { term: "chingue", lang: "es" }, { term: "chíngate", lang: "es" },
  { term: "chingad", lang: "es", substring: true }, { term: "chinga tu madre", lang: "es" },
  { term: "pinche", lang: "es" }, { term: "pinches", lang: "es" },
  { term: "la concha de tu madre", lang: "es" },
  { term: "malparid", lang: "es", substring: true },
  // sexual / anatomical
  { term: "verga", lang: "es" }, { term: "vergas", lang: "es" }, { term: "vete a la verga", lang: "es" },
  { term: "pinga", lang: "es" }, { term: "pingas", lang: "es" },
  { term: "chocha", lang: "es" }, { term: "crica", lang: "es" },
  { term: "culo", lang: "es" }, { term: "culos", lang: "es" },
  { term: "culear", lang: "es" }, { term: "culiar", lang: "es" },
  { term: "follar", lang: "es" }, { term: "follando", lang: "es" },
  { term: "singar", lang: "es" }, { term: "singao", lang: "es" }, { term: "singada", lang: "es" },
  { term: "mamaguev", lang: "es", substring: true }, { term: "mamahuevo", lang: "es" },
  { term: "mamabich", lang: "es", substring: true }, { term: "mama bicho", lang: "es" },
  { term: "guaricha", lang: "es" },
  // slurs — race / ethnicity / nationality
  { term: "sudaca", lang: "es" }, { term: "sudacas", lang: "es" },
  { term: "negrata", lang: "es" }, { term: "bembón", lang: "es" },
  { term: "espalda mojada", lang: "es" }, { term: "espaldas mojadas", lang: "es" },
  // slurs — sexual orientation / gender identity
  { term: "maricón", lang: "es" }, { term: "maricones", lang: "es" }, { term: "maricona", lang: "es" },
  { term: "marica", lang: "es" }, { term: "maricas", lang: "es" },
  { term: "joto", lang: "es" }, { term: "jotos", lang: "es" }, { term: "puto", lang: "es" }, { term: "putos", lang: "es" },
  { term: "mariposón", lang: "es" }, { term: "bugarrón", lang: "es" },
  { term: "marimacha", lang: "es" }, { term: "machorra", lang: "es" }, { term: "travelo", lang: "es" },
  // slurs — disability
  { term: "mongolo", lang: "es" }, { term: "mongólico", lang: "es" }, { term: "mongólica", lang: "es" },
  { term: "subnormal", lang: "es" }, { term: "retrasado mental", lang: "es" }, { term: "retrasada mental", lang: "es" },
  // insults
  { term: "pendej", lang: "es", substring: true },
  { term: "cabrón", lang: "es" }, { term: "cabrona", lang: "es" }, { term: "cabrones", lang: "es" },
  { term: "huevón", lang: "es" }, { term: "güevón", lang: "es" }, { term: "webón", lang: "es" },
  { term: "culero", lang: "es" }, { term: "culera", lang: "es" },
  { term: "imbécil", lang: "es" }, { term: "pariguayo", lang: "es" },
  // threats
  { term: "te voy a matar", lang: "es" }, { term: "te mato", lang: "es" }, { term: "matarte", lang: "es" },
  { term: "te quiero matar", lang: "es" }, { term: "vas a morir", lang: "es" },
  { term: "te voy a quebrar", lang: "es" },
  { term: "te pego un tiro", lang: "es" }, { term: "te voy a pegar un tiro", lang: "es" },
  { term: "te meto un tiro", lang: "es" }, { term: "te voy a dar un balazo", lang: "es" },
  { term: "te parto la cara", lang: "es" }, { term: "te rompo la cara", lang: "es" },
  { term: "te voy a partir la cara", lang: "es" },
];

const HT: readonly SeedTerm[] = [
  // profanity / vulgar
  { term: "kolangèt", lang: "ht", substring: true },
  { term: "langèt", lang: "ht" }, { term: "langet", lang: "ht" },
  { term: "langèt manman w", lang: "ht" }, { term: "koko manman w", lang: "ht" },
  { term: "koko", lang: "ht" }, { term: "zozo", lang: "ht" },
  { term: "bouzen", lang: "ht" }, { term: "pitit bouzen", lang: "ht" },
  { term: "salòp", lang: "ht" }, { term: "trou bouda", lang: "ht" },
  // slurs — sexual orientation
  { term: "masisi", lang: "ht" }, { term: "makòmè", lang: "ht" }, { term: "madivin", lang: "ht" },
  // insults
  { term: "enbesil", lang: "ht" },
  // threats
  { term: "touye w", lang: "ht" }, { term: "touye ou", lang: "ht" }, { term: "tiye w", lang: "ht" },
  { term: "mwen pral touye", lang: "ht" }, { term: "m pral touye", lang: "ht" },
  { term: "tire sou ou", lang: "ht" }, { term: "tire sou w", lang: "ht" },
  { term: "m ap kraze w", lang: "ht" }, { term: "m ap kase bouch ou", lang: "ht" },
  { term: "ou se yon nonm mouri", lang: "ht" },
];

export const SEED_TERMS: readonly SeedTerm[] = [...EN, ...ES, ...HT];
