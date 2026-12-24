// Dependency-free (the proxy imports it).

/**
 * The path without backslashes stuck on the end (/plan%5C -> /plan), or null
 * when there are none. Crawlers that read links out of escaped JSON ask for
 * these. On Vercel such a path matches the real page but its file can't be
 * loaded, so /plan%5C answered with a 500 (24 Oct and 24 Dec 2026).
 */
export function withoutTrailingBackslash(pathname: string) {
  const clean = pathname.replace(/(?:%5C\/*)+$/i, "");
  if (clean === pathname) return null;
  // One leading slash only: Next.js shortens same-site redirects to a path,
  // and "//evil.example" as a path would leave the site.
  return "/" + clean.replace(/^\/+/, "");
}
