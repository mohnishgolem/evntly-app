import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

// "Review → Sign in → Confirm & save": where the owner is in claiming their
// listing. Three screens, then it's saved.
const STEPS = ["Review", "Sign in", "Save"] as const;

export function ClaimSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol aria-label={`Step ${current} of 3`} className="mb-5 flex items-center gap-2 text-xs font-medium">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < current;
        const here = n === current;
        return (
          <li key={label} className="flex items-center gap-2" aria-current={here ? "step" : undefined}>
            <span
              className={cn(
                "flex size-6 items-center justify-center rounded-full tabular-nums",
                done ? "bg-primary text-primary-foreground" : here ? "bg-primary/15 text-primary-text ring-1 ring-primary/50" : "bg-muted text-muted-foreground"
              )}
            >
              {done ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : n}
            </span>
            <span className={here ? "text-foreground" : "text-muted-foreground"}>{label}</span>
            {n < STEPS.length && <span className="h-px w-4 bg-border sm:w-8" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
