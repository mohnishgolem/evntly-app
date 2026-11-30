import type { ServiceAreaVerdict } from "./types";

// Is this business in (or does it serve) Greater Sydney?
//
// "sydney"  = the business's own words name Sydney or a Greater Sydney
//             region/suburb, or a Greater Sydney postcode;
// "outside" = it names somewhere else in Australia and nothing in Sydney;
// "unknown" = nothing either way (a human checks; never assumed).
// Sydney's 02 phone code alone isn't enough (it covers much of NSW).

export const SYDNEY_REGIONS = [
  "sydney", "greater sydney", "western sydney", "south western sydney", "south west sydney", "north west sydney",
  "inner west", "north shore", "lower north shore", "upper north shore", "northern beaches", "eastern suburbs",
  "hills district", "the hills", "sutherland shire", "the shire", "macarthur", "st george", "canterbury-bankstown",
];

// Suburbs and LGAs (not exhaustive; regions above catch most sites).
export const SYDNEY_SUBURBS = [
  "parramatta", "penrith", "blacktown", "liverpool", "campbelltown", "camden", "fairfield", "cabramatta", "bankstown",
  "castle hill", "baulkham hills", "kellyville", "rouse hill", "norwest", "bella vista", "epping", "ryde", "macquarie park",
  "chatswood", "hornsby", "north sydney", "mosman", "manly", "dee why", "brookvale", "bondi", "randwick", "coogee",
  "double bay", "paddington", "surry hills", "newtown", "marrickville", "leichhardt", "balmain", "strathfield", "burwood",
  "auburn", "lidcombe", "homebush", "rhodes", "hurstville", "kogarah", "rockdale", "sutherland", "cronulla", "miranda",
  "menai", "engadine", "wetherill park", "prestons", "leppington", "oran park", "narellan", "st marys", "mount druitt",
  "rooty hill", "quakers hill", "schofields", "marsden park", "riverstone", "windsor", "richmond", "glenmore park",
  "emu plains", "harris park", "westmead", "merrylands", "granville", "guildford", "wentworthville", "toongabbie",
  "seven hills", "winston hills", "carlingford", "pennant hills", "beecroft", "dural", "galston", "cherrybrook",
  "west pennant hills", "box hill", "the ponds", "stanhope gardens", "glenwood", "kings langley", "lalor park",
  "concord", "five dock", "drummoyne", "ashfield", "enfield", "lakemba", "punchbowl", "revesby", "padstow", "panania",
  "moorebank", "casula", "edmondson park", "green valley", "hoxton park", "bossley park", "greystanes", "pendle hill",
  "alexandria", "waterloo", "redfern", "zetland", "mascot", "botany", "maroubra", "matraville", "eastwood", "gladesville",
  "lane cove", "willoughby", "st leonards", "crows nest", "neutral bay", "cremorne", "wahroonga", "turramurra", "pymble",
  "gordon", "killara", "lindfield", "roseville", "frenchs forest", "belrose", "terrey hills", "mona vale", "avalon",
  "sydney cbd", "haymarket", "pyrmont", "ultimo", "darlinghurst", "potts point", "woollahra", "vaucluse", "rose bay",
  "north richmond", "kurrajong", "centennial park", "bondi junction", "clovelly", "kensington", "frenchs forest", "forestville", "balgowlah",
  "fairlight", "narrabeen", "collaroy", "jordan springs", "the ponds", "kellyville ridge", "hoxton park", "bankstown",
];

// Not "Victoria" or "Orange": too often a street, a park or a colour.
export const OUTSIDE_PLACES = [
  "melbourne", "brisbane", "gold coast", "sunshine coast", "perth", "adelaide", "hobart", "darwin", "canberra",
  "newcastle", "central coast", "wollongong", "illawarra", "hunter valley", "blue mountains", "southern highlands",
  "port macquarie", "coffs harbour", "byron bay", "ballina", "lismore", "tamworth", "dubbo", "bathurst",
  "wagga wagga", "albury", "shoalhaven", "nowra", "queensland", "western australia", "south australia",
  "tasmania", "new zealand", "auckland",
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (terms: string[]) => new RegExp(`\\b(${terms.map(escape).join("|")})\\b`, "gi");
const SYDNEY_RE = wordRe([...SYDNEY_REGIONS, ...SYDNEY_SUBURBS]);
const OUTSIDE_RE = wordRe(OUTSIDE_PLACES);
// Greater Sydney postcodes (NSW 2000–2249, 2555–2574, 2740–2786), next to NSW.
const POSTCODE_RE = /\bNSW,?\s*(2(?:0\d\d|1\d\d|2[0-4]\d|55[5-9]|56\d|57[0-4]|7[4-7]\d|78[0-6]))\b/gi;

export function serviceArea(texts: string[]): ServiceAreaVerdict {
  const all = texts.filter(Boolean).join("\n");
  const sydney = new Set<string>();
  for (const m of all.matchAll(SYDNEY_RE)) sydney.add(m[1].toLowerCase());
  for (const m of all.matchAll(POSTCODE_RE)) sydney.add(`NSW ${m[1]}`);
  const outside = new Set<string>();
  for (const m of all.matchAll(OUTSIDE_RE)) outside.add(m[1].toLowerCase());
  // "Blue Mountains to Sydney" etc. still counts as serving Sydney.
  if (sydney.size) {
    return {
      verdict: "sydney",
      matched: [...sydney].slice(0, 8),
      note: `Mentions ${[...sydney].slice(0, 4).join(", ")}${outside.size ? ` (also ${[...outside].slice(0, 3).join(", ")})` : ""}`,
    };
  }
  if (outside.size) return { verdict: "outside", matched: [...outside].slice(0, 8), note: `Only mentions ${[...outside].slice(0, 4).join(", ")}` };
  return { verdict: "unknown", matched: [], note: "No location found on the pages read" };
}

/** The first Sydney place named, nicely cased, for the listing's city field. */
export function primaryPlace(v: ServiceAreaVerdict): string | null {
  const place = v.verdict === "sydney" ? v.matched.find((m) => !m.startsWith("NSW")) : null;
  if (!place) return null;
  return place.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bCbd\b/, "CBD");
}
