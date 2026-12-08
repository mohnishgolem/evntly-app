import { Plus } from "lucide-react";
import { inclusionSuggestionsFor } from "@/lib/package-inclusions";

/**
 * One-tap "What's included" suggestions for the vendor's category. A tap
 * adds the line to the package's list, where the vendor can edit it. Hides
 * what's already listed; nothing when the category has none.
 */
export function InclusionSuggestions({
  category,
  current,
  onAdd,
}: {
  category: string | null | undefined;
  current: readonly string[];
  onAdd: (item: string) => void;
}) {
  const have = new Set(current.map((c) => c.trim().toLowerCase()));
  const left = inclusionSuggestionsFor(category).filter((s) => !have.has(s.toLowerCase()));
  if (!left.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Suggestions for what's included">
      {left.map((s) => (
        <button key={s} type="button" onClick={() => onAdd(s)} className="btn-raised inline-flex h-8 items-center gap-1 rounded-full px-3 text-[13px] font-medium">
          <Plus className="size-3.5" aria-hidden /> {s}
        </button>
      ))}
    </div>
  );
}
