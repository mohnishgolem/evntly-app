// Photo order on a vendor's listing. The first photo is the cover: the
// listing card (search, home, map) uses the first IMAGES in this order
// (listing_portfolio_cover_urls), and the profile gallery opens on it.
// portfolio_items.sort_order holds the position; new uploads have none and
// go last until the vendor reorders.

/** Moves `id` one place earlier (delta -1) or later (+1). Unchanged at the ends. */
export function movePortfolioItem(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return [...ids];
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Puts `id` first (the cover); the rest keep their order. */
export function makePortfolioCover(ids: readonly string[], id: string): string[] {
  if (!ids.includes(id)) return [...ids];
  return [id, ...ids.filter((x) => x !== id)];
}

/** The submitted order is exactly the listing's items, each once. */
export function isSameItemSet(submitted: readonly string[], existing: readonly string[]): boolean {
  if (submitted.length !== existing.length) return false;
  const unique = new Set(submitted);
  return unique.size === submitted.length && existing.every((id) => unique.has(id));
}
