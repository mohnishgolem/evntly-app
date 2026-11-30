import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

// A polite, defensive fetcher for official business websites.
//
//   * robots.txt is read first and obeyed (our agent token, then "*");
//     an unreachable robots.txt (network error, 5xx) means "don't fetch";
//     a 404 means "no rules" (the standard meaning);
//   * a clear User-Agent naming Evntly and a page about the bot, with no
//     personal data in it;
//   * timeouts, at most 2 retries with backoff (network errors / 5xx / 429),
//     at least `minIntervalMs` between requests to the same host;
//   * an in-memory cache, so one run never fetches a page twice;
//   * http(s) only, standard ports, no private/loopback/link-local hosts
//     (checked again after DNS and on every redirect), at most 4 MB,
//     HTML/text only, at most 3 redirects.
//
// Responses are returned as text for sanitize.ts. Nothing fetched is ever
// executed or obeyed.

export const DISCOVERY_USER_AGENT = "EvntlyDiscoveryBot/1.0 (+https://evntlyapp.com/discovery-bot)";
const AGENT_TOKEN = "evntlydiscoverybot";

export type FetchResult =
  | { ok: true; url: string; status: number; body: string; fetchedAt: string; fromCache: boolean }
  | { ok: false; url: string; reason: "robots" | "blocked_host" | "http" | "network" | "timeout" | "too_large" | "not_html" | "bad_url"; status?: number; fetchedAt: string };

export type FetcherOptions = {
  fetchImpl?: typeof fetch;
  resolveHost?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
  minIntervalMs?: number;
  retries?: number;
  maxBytes?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

type Rules = { allow: string[]; disallow: string[] } | "deny_all";

/** Parse robots.txt: the group for our token if present, else "*". */
export function parseRobots(text: string, token = AGENT_TOKEN): { allow: string[]; disallow: string[] } {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "allow" && value) current.allow.push(value);
    if (key === "disallow" && value) current.disallow.push(value);
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && token.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return { allow: chosen.flatMap((g) => g.allow), disallow: chosen.flatMap((g) => g.disallow) };
}

function ruleMatches(rule: string, path: string): number {
  // Supports * wildcards and $ end anchors; returns match length or -1.
  const anchored = rule.endsWith("$");
  const body = anchored ? rule.slice(0, -1) : rule;
  const re = new RegExp("^" + body.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(path) ? rule.length : -1;
}

/** Longest matching rule wins; Allow wins ties. */
export function robotsAllows(rules: { allow: string[]; disallow: string[] }, path: string): boolean {
  const best = (list: string[]) => Math.max(-1, ...list.map((r) => ruleMatches(r, path)));
  const a = best(rules.allow);
  const d = best(rules.disallow);
  return d < 0 || a >= d;
}

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:") || v.startsWith("ff");
}

export class PoliteFetcher {
  private cache = new Map<string, FetchResult>();
  private robots = new Map<string, Promise<Rules>>();
  private lastHit = new Map<string, number>();
  private queue = new Map<string, Promise<void>>();
  readonly opts: Required<FetcherOptions>;
  /** Network requests actually made (cache hits excluded). */
  requests = 0;

  constructor(opts: FetcherOptions = {}) {
    this.opts = {
      fetchImpl: opts.fetchImpl ?? fetch,
      resolveHost: opts.resolveHost ?? (async (h) => (await lookup(h, { all: true })).map((r) => r.address)),
      timeoutMs: opts.timeoutMs ?? 10_000,
      minIntervalMs: opts.minIntervalMs ?? 2_000,
      retries: opts.retries ?? 2,
      maxBytes: opts.maxBytes ?? 4_000_000,
      now: opts.now ?? Date.now,
      sleep: opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    };
  }

  private stamp() {
    return new Date(this.opts.now()).toISOString();
  }

  private async safeUrl(raw: string): Promise<URL | null> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== "80" && url.port !== "443") return null;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!host.includes(".") || /(^|\.)(localhost|local|internal|test)$/i.test(host)) return null;
    if (isIP(host)) return isPrivateAddress(host) ? null : url;
    try {
      const addrs = await this.opts.resolveHost(host);
      if (!addrs.length || addrs.some(isPrivateAddress)) return null;
    } catch {
      return null;
    }
    url.hash = "";
    return url;
  }

  /** Wait for this host's turn (per-host rate limit, requests serialised per host). */
  private async turn(host: string) {
    const prev = this.queue.get(host) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((r) => (release = r));
    this.queue.set(host, prev.then(() => mine));
    await prev;
    const wait = (this.lastHit.get(host) ?? -Infinity) + this.opts.minIntervalMs - this.opts.now();
    if (wait > 0) await this.opts.sleep(wait);
    this.lastHit.set(host, this.opts.now());
    return release;
  }

  private async raw(url: URL, accept: string): Promise<{ status: number; body: string; location: string | null; type: string } | { error: "network" | "timeout" | "too_large" }> {
    const release = await this.turn(url.host);
    try {
      for (let attempt = 0; ; attempt++) {
        this.requests++;
        try {
          const res = await this.opts.fetchImpl(url.toString(), {
            redirect: "manual",
            headers: { "User-Agent": DISCOVERY_USER_AGENT, Accept: accept, "Accept-Language": "en-AU,en;q=0.8" },
            signal: AbortSignal.timeout(this.opts.timeoutMs),
          });
          if ((res.status >= 500 || res.status === 429) && attempt < this.opts.retries) {
            await this.opts.sleep(1_000 * 2 ** attempt);
            continue;
          }
          const len = Number(res.headers.get("content-length") ?? 0);
          if (len > this.opts.maxBytes) return { error: "too_large" };
          const body = await res.text();
          if (body.length > this.opts.maxBytes) return { error: "too_large" };
          return { status: res.status, body, location: res.headers.get("location"), type: res.headers.get("content-type") ?? "" };
        } catch (e) {
          const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
          if (attempt < this.opts.retries) {
            await this.opts.sleep(1_000 * 2 ** attempt);
            continue;
          }
          return { error: timeout ? "timeout" : "network" };
        }
      }
    } finally {
      release();
    }
  }

  private rulesFor(url: URL): Promise<Rules> {
    const key = url.origin;
    let p = this.robots.get(key);
    if (!p) {
      p = (async () => {
        const r = await this.raw(new URL("/robots.txt", url.origin), "text/plain");
        if ("error" in r) return "deny_all";
        if (r.status >= 500) return "deny_all";
        if (r.status >= 400) return { allow: [], disallow: [] };
        if (r.status >= 300) return { allow: [], disallow: [] };
        return parseRobots(r.body);
      })();
      this.robots.set(key, p);
    }
    return p;
  }

  async allowed(raw: string): Promise<boolean> {
    const url = await this.safeUrl(raw);
    if (!url) return false;
    const rules = await this.rulesFor(url);
    return rules !== "deny_all" && robotsAllows(rules, url.pathname + url.search);
  }

  /** Fetch one HTML page (or, with json: true, a JSON API response), obeying robots.txt on every hop. */
  async get(raw: string, opts: { json?: boolean } = {}): Promise<FetchResult> {
    const key = opts.json ? `json:${raw}` : raw;
    const cached = this.cache.get(key);
    if (cached) return cached.ok ? { ...cached, fromCache: true } : cached;
    let current = raw;
    let result: FetchResult | null = null;
    for (let hop = 0; hop <= 3 && !result; hop++) {
      const url = await this.safeUrl(current);
      if (!url) {
        result = { ok: false, url: current, reason: hop === 0 && !/^https?:\/\//i.test(current) ? "bad_url" : "blocked_host", fetchedAt: this.stamp() };
        break;
      }
      const rules = await this.rulesFor(url);
      if (rules === "deny_all" || !robotsAllows(rules, url.pathname + url.search)) {
        result = { ok: false, url: url.toString(), reason: "robots", fetchedAt: this.stamp() };
        break;
      }
      const r = await this.raw(url, opts.json ? "application/json" : "text/html,application/xhtml+xml;q=0.9,text/plain;q=0.5");
      if ("error" in r) {
        result = { ok: false, url: url.toString(), reason: r.error, fetchedAt: this.stamp() };
      } else if (r.status >= 300 && r.status < 400 && r.location) {
        current = new URL(r.location, url).toString();
      } else if (r.status >= 400) {
        result = { ok: false, url: url.toString(), reason: "http", status: r.status, fetchedAt: this.stamp() };
      } else if (r.type && !(opts.json ? /json/i : /html|text\/plain/i).test(r.type)) {
        result = { ok: false, url: url.toString(), reason: "not_html", status: r.status, fetchedAt: this.stamp() };
      } else {
        result = { ok: true, url: url.toString(), status: r.status, body: r.body, fetchedAt: this.stamp(), fromCache: false };
      }
    }
    result ??= { ok: false, url: current, reason: "http", fetchedAt: this.stamp() };
    this.cache.set(key, result);
    return result;
  }
}
