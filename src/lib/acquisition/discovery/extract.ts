import { EVENT_TYPES } from "@/lib/config";
import { instagramHandle, normalizeAbn, websiteDomain } from "./normalize";
import type { CleanPage } from "./sanitize";
import type { Evidence } from "./types";

// Facts from a business's own (sanitised) pages, each with its evidence.
// Only things the page states: name, Instagram link, published email and
// phone, ABN, which kinds of events they mention. Never prices, packages,
// reviews, awards, years of experience or qualifications: those stay for
// the owner to add, so they can't be wrong in our name.

export type PageFacts = {
  /** Suburb of a street address printed on their site, when there is one. */
  addressSuburb: string | null;
  businessName: string | null;
  instagram: string | null;
  emails: string[];
  phones: string[];
  abn: string | null;
  eventTypes: string[];
  /** Same-site pages worth reading next (about, contact, services). */
  nextPages: string[];
  evidence: Evidence[];
};

// Keys are Evntly's EVENT_TYPES (src/lib/config.ts).
// Keys are Evntly's EVENT_TYPES (src/lib/config.ts). Deliberately narrow
// (hand-checked 1 Dec 2026): "celebrate your natural beauty", "bridal
// parties", "congratulations on your engagement" and an Acknowledgement of
// Country's "cultural practices" are NOT event types they serve.
const EVENT_WORDS: Record<string, RegExp> = {
  Wedding: /\b(weddings?|bridal|brides?|elopements?)\b/i,
  Birthday: /\b(birthdays?|1st birthday|21st|30th|40th|50th)\b/i,
  Corporate: /\b(corporate|conferences?|product launch(es)?|end of year part(y|ies))\b/i,
  Engagement: /\b(engagement (part(y|ies)|celebrations?|shoots?|sessions?)|engagements)\b/i,
  Cultural: /\b(cultural (weddings?|celebrations?|events?|ceremon(y|ies))|mehndi|mehendi|sangeet|henna|nikah|haldi|christenings?|baptisms?|diwali|eid|lunar new year)\b/i,
  Party: /(?<!\b(?:bridal|wedding) )\b(part(y|ies)|baby showers?|anniversar(y|ies)|graduations?)\b/i,
};

function cleanTitle(title: string): string | null {
  // "Home | Petal & Stem — Sydney Florist" → "Petal & Stem"
  const parts = title.split(/\s+[|–—-]\s+|\s+::\s+/).map((p) => p.trim()).filter(Boolean);
  const generic = /^(home|welcome|about( us)?|contact( us)?|index|services|official (site|website))$/i;
  const pick = parts.find((p) => !generic.test(p) && p.length >= 2 && p.length <= 80);
  return pick ?? null;
}

export function extractFacts(pages: CleanPage[], fetchedAt: (url: string) => string): PageFacts {
  const evidence: Evidence[] = [];
  const add = (field: string, value: string, page: CleanPage, method: Evidence["method"]) =>
    evidence.push({ field, value: value.slice(0, 300), source_url: page.url, fetched_at: fetchedAt(page.url), method });

  let businessName: string | null = null;
  let instagram: string | null = null;
  let abn: string | null = null;
  const emails = new Set<string>();
  const phones = new Set<string>();
  const events = new Set<string>();
  const nextPages = new Set<string>();

  for (const page of pages) {
    const home = page === pages[0];
    // Name: JSON-LD Organization/LocalBusiness name, og:site_name, then <title>.
    if (!businessName) {
      const org = page.jsonLd.find((j) => /Organization|LocalBusiness|Service|Store|Florist|Bakery|Planner/i.test(String(j["@type"] ?? "")) && typeof j.name === "string");
      if (org) {
        businessName = String(org.name).trim().slice(0, 120);
        add("businessName", businessName, page, "json_ld");
      } else if (page.siteName) {
        businessName = page.siteName.slice(0, 120);
        add("businessName", businessName, page, "html_meta");
      } else if (home && cleanTitle(page.title)) {
        businessName = cleanTitle(page.title)!;
        add("businessName", businessName, page, "html_title");
      }
    }

    const origin = websiteDomain(page.url);
    for (const href of page.links) {
      const ig = /instagram\.com\//i.test(href) ? instagramHandle(href) : null;
      if (ig && !instagram && !["p", "explore", "reel", "accounts", "stories"].includes(ig)) {
        instagram = ig;
        add("instagram", `@${ig}`, page, "page_link");
      }
      const mail = href.match(/^mailto:([^?]+)/i);
      if (mail) {
        const e = decodeURIComponent(mail[1]).trim().toLowerCase();
        if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && !emails.has(e)) {
          emails.add(e);
          add("email", e, page, "page_link");
        }
      }
      const tel = href.match(/^tel:([+\d\s()-]{8,20})$/i);
      if (tel && !phones.has(tel[1].replace(/\s+/g, ""))) {
        phones.add(tel[1].replace(/\s+/g, ""));
        add("phone", tel[1].trim(), page, "page_link");
      }
      // Same-site pages worth a look.
      try {
        const u = new URL(href, page.url);
        if (websiteDomain(u.toString()) === origin && /\/(about|our-story|contact|services|weddings?|packages|faq)(\/|$)/i.test(u.pathname)) {
          u.hash = "";
          u.search = "";
          nextPages.add(u.toString());
        }
      } catch {
        // ignore
      }
    }

    // Published emails in the text (not guessed: only what's written there).
    for (const m of page.text.matchAll(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g)) {
      const e = m[0].toLowerCase();
      if (!emails.has(e) && !/\.(png|jpe?g|webp|gif|svg)$/.test(e) && !/(sentry|wixpress|example)\./.test(e)) {
        emails.add(e);
        add("email", e, page, "page_text");
      }
    }
    // ABN: "ABN 51 824 753 556", only with a valid checksum.
    if (!abn) {
      const m = page.text.match(/\bA\.?B\.?N\.?\s*:?\s*((?:\d\s?){11})\b/i);
      const v = m ? normalizeAbn(m[1]) : null;
      if (v) {
        abn = v;
        add("abn", v, page, "page_text");
      }
    }
    for (const [type, re] of Object.entries(EVENT_WORDS)) {
      if (!events.has(type) && (EVENT_TYPES as readonly string[]).includes(type)) {
        const m = (page.text + " " + page.metaDescription).match(re);
        if (m) {
          events.add(type);
          add("eventTypes", `${type} (mentions "${m[0]}")`, page, "page_text");
        }
      }
    }
  }

  // "41B Yobarnie Avenue, North Richmond": the suburb of a street address on their own site.
  let addressSuburb: string | null = null;
  for (const page of pages) {
    const m = page.text.match(/\b\d{1,5}[A-Z]?(?:\/\d+)?\s+(?:[A-Z][a-z]+\s){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Parade|Pde|Highway|Hwy|Lane|Ln|Way|Place|Pl|Crescent|Cres|Boulevard|Blvd|Terrace|Tce|Close|Court|Ct)\b\.?,?\s+((?:[A-Z][a-z]+)(?:\s[A-Z][a-z]+)?)(?=\s*(?:,|NSW|\d{4}|$|\s[A-Z][a-z]+\s))/);
    if (m) {
      addressSuburb = m[1].trim();
      add("address", m[0].trim(), page, "page_text");
      break;
    }
  }

  return {
    addressSuburb,
    businessName,
    instagram,
    emails: [...emails].slice(0, 5),
    phones: [...phones].slice(0, 3),
    abn,
    eventTypes: [...events],
    nextPages: [...nextPages].slice(0, 4),
    evidence,
  };
}
