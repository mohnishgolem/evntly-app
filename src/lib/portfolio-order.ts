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

/**
 * Takes `id` out and puts it at `toIndex` (drag and drop). Targets past
 * either end are clamped. Unknown id or same place: an unchanged copy.
 */
export function movePortfolioItemTo(ids: readonly string[], id: string, toIndex: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const to = Math.min(Math.max(Math.trunc(toIndex), 0), ids.length - 1);
  const next = [...ids];
  if (to === from) return next;
  next.splice(from, 1);
  next.splice(to, 0, id);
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
