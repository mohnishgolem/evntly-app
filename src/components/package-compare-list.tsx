import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatAud } from "@/lib/payments/money";
import { packageInterestLine } from "@/lib/package-inclusions";

/** A vendor's active package as the quote form shows it. */
export type ComparePackage = {
  id: string;
  name: string;
  priceCents: number;
  includedHours: number | null;
  inclusions: string[];
};

/**
 * The vendor's packages side by side in the quote request form: price, hours
 * and what's included, so customers can compare without leaving the form.
 * "Ask about this one" adds a sentence to their own details (no new field);
 * tapping it again takes the sentence out.
 */
export function PackageCompareList({
  vendorName,
  packages,
  details,
  onAsk,
}: {
  vendorName: string;
  packages: ComparePackage[];
  /** The customer's free-text details, to show which package they asked about. */
  details: string;
  onAsk: (pkg: ComparePackage) => void;
}) {
  if (!packages.length) return null;
  return (
    <details className="group rounded-xl surface-pressed p-3" open={packages.length <= 2}>
      <summary className="cursor-pointer text-sm font-medium">
        Compare {vendorName}&apos;s packages ({packages.length})
      </summary>
      <ul className="mt-3 space-y-3">
        {packages.map((p) => {
          const asked = details.includes(packageInterestLine(p.name));
          return (
            <li key={p.id} className="rounded-xl bg-background p-3 ring-1 ring-border">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold">{p.name}</p>
                <p className="shrink-0 text-sm font-bold tabular-nums">{formatAud(p.priceCents)}</p>
              </div>
              {p.includedHours ? <p className="text-xs text-muted-foreground">{Number(p.includedHours)} hrs included</p> : null}
              {p.inclusions.length > 0 && (
                <ul className="mt-2 space-y-1 text-[13px]" aria-label={`What's included in ${p.name}`}>
                  {p.inclusions.map((item, i) => (
                    <li key={`${i}-${item}`} className="flex gap-1.5">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-success-text" aria-hidden />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                aria-pressed={asked}
                onClick={() => onAsk(p)}
                className={cn("mt-2 h-8 rounded-full px-3 text-[13px] font-medium", asked ? "surface-pressed ring-1 ring-primary/40" : "btn-raised")}
              >
                {asked ? `Asking about ${p.name} (tap to undo)` : `Ask about ${p.name}`}
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
