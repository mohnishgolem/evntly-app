"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { inclusionSuggestionsFor, MAX_INCLUSIONS } from "@/lib/package-inclusions";

/**
 * One-tap "What's included" suggestions for the vendor's category. A tap
 * adds the line to the package's list, where the vendor can edit it. Hides
 * what's already listed, and everything once the list is full (20).
 * After a tap, focus moves to the next suggestion, or back to the text box
 * (fallbackFocusId) when none are left, so keyboard users keep their place.
 */
export function InclusionSuggestions({
  category,
  current,
  onAdd,
  fallbackFocusId,
}: {
  category: string | null | undefined;
  current: readonly string[];
  onAdd: (item: string) => void;
  /** The inclusions text box, focused when the last suggestion is used. */
  fallbackFocusId?: string;
}) {
  const labelId = useId();
  const group = useRef<HTMLDivElement>(null);
  const [refocus, setRefocus] = useState<number | null>(null);
  const have = new Set(current.map((c) => c.trim().toLowerCase()));
  const left = current.length >= MAX_INCLUSIONS ? [] : inclusionSuggestionsFor(category).filter((s) => !have.has(s.toLowerCase()));

  useEffect(() => {
    if (refocus === null) return;
    const buttons = group.current?.querySelectorAll("button");
    const next = buttons?.[Math.min(refocus, buttons.length - 1)];
    if (next) next.focus();
    else if (fallbackFocusId) document.getElementById(fallbackFocusId)?.focus();
  }, [refocus, left.length, fallbackFocusId]);

  if (!left.length) return null;
  return (
    <div className="space-y-1.5 pt-1">
      <p id={labelId} className="text-xs text-muted-foreground">
        Suggestions: tap only what this price includes.
      </p>
      <div ref={group} role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
        {left.map((s, i) => (
          <button
            key={s}
            type="button"
            aria-label={`Add "${s}"`}
            onClick={() => {
              setRefocus(i);
              onAdd(s);
            }}
            className="btn-raised inline-flex h-9 items-center gap-1 rounded-full px-3 text-[13px] font-medium"
          >
            <Plus className="size-3.5" aria-hidden /> {s}
          </button>
        ))}
      </div>
    </div>
  );
}
