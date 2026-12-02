// Fetched pages are UNTRUSTED. This turns HTML into plain facts the engine
// can read with regular expressions: visible text, title, meta description,
// links, JSON-LD. Scripts, styles, iframes, forms, comments and hidden
// elements are removed first. Nothing here executes or follows anything a
// page says; text that looks like instructions to an AI is flagged so a
// reviewer sees it, and it is never passed on as an instruction.

export type CleanPage = {
  url: string;
  title: string;
  metaDescription: string;
  siteName: string;
  text: string;
  links: string[];
  jsonLd: Record<string, unknown>[];
  /** Phrases that look like prompt injection, for the reviewer. */
  suspicious: string[];
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", hellip: "…" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
    }
    return ENTITIES[code.toLowerCase()] ?? m;
  });
}

const INJECTION = [
  /ignore (all |any )?(previous|prior|above) (instructions|prompts)/i,
  /\b(system prompt|you are (an? )?(ai|assistant|language model)|as an ai)\b/i,
  /\b(disregard|override) (these|your|the) (rules|instructions)/i,
  /<\s*\/?\s*(system|assistant|instructions?)\s*>/i,
];

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? "") : null;
}

export function sanitizeHtml(html: string, url: string): CleanPage {
  const src = html.slice(0, 2_000_000);

  const jsonLd: Record<string, unknown>[] = [];
  for (const m of src.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.["@graph"]) ? parsed["@graph"] : [parsed];
      for (const it of items) if (it && typeof it === "object") jsonLd.push(it as Record<string, unknown>);
    } catch {
      // Malformed JSON-LD is ignored.
    }
  }

  let title = "";
  let metaDescription = "";
  let siteName = "";
  for (const m of src.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (attr(tag, "name") ?? attr(tag, "property") ?? "").toLowerCase();
    const content = attr(tag, "content") ?? "";
    if ((key === "description" || key === "og:description") && !metaDescription) metaDescription = content.trim();
    if (key === "og:site_name" && !siteName) siteName = content.trim();
  }
  const t = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (t) title = decodeEntities(t[1]).replace(/\s+/g, " ").trim();

  const links: string[] = [];
  for (const m of src.matchAll(/<a\b[^>]*>/gi)) {
    const href = attr(m[0], "href");
    if (href) links.push(href.trim());
  }

  const visible = src
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|iframe|template|svg|object|embed|form|select|textarea|button|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    // Elements hidden from people (a common place to hide instructions for bots).
    .replace(/<([a-z0-9]+)\b[^>]*(\bhidden\b|aria-hidden\s*=\s*["']true|display\s*:\s*none|visibility\s*:\s*hidden)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/section|\/article|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeEntities(visible)
    .replace(/[\u0000-\u0008\u000b-\u001f\u200b-\u200f\u2028-\u202e\u2060-\u206f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
    .slice(0, 200_000);

  const suspicious = INJECTION.flatMap((re) => {
    const m = (text + "\n" + metaDescription).match(re);
    return m ? [m[0].slice(0, 80)] : [];
  });

  return { url, title, metaDescription, siteName, text, links, jsonLd, suspicious };
}
