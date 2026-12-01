"use client";

import { startTransition, useActionState, useState, type ComponentProps } from "react";
import { CheckCircle2, Loader2, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveQuoteProfile, type QuoteProfileState } from "@/lib/actions/quote-profile";
import { REPLY_OPTIONS } from "@/lib/quote-suggestions";
import { digitsOnly } from "@/lib/dollars";

export type PriceDisplay = "quote" | "from" | "range" | "packages";

export type QuoteProfileValues = {
  services: string[];
  needs: string;
  replyHours: number | null;
  rangeMin: number | null;
  rangeMax: number | null;
  display: PriceDisplay;
  priceFrom: number | null;
  rangePublic: boolean;
  /** True when services/needs are our suggestions, not yet saved by the vendor. */
  suggested?: boolean;
};

const DISPLAY_OPTIONS: { value: PriceDisplay; label: string; hint: string }[] = [
  { value: "quote", label: "Request a custom quote", hint: "No figure shown" },
  { value: "from", label: "Starting price", hint: "e.g. From $800" },
  { value: "range", label: "Estimated range", hint: "e.g. $1,500–$3,000" },
  { value: "packages", label: "My packages", hint: "Customers see your packages" },
];

/** Dollar field: the $ is part of the field, the vendor types digits only. */
function MoneyInput({ className, defaultValue, ...props }: Omit<ComponentProps<typeof Input>, "type" | "inputMode" | "defaultValue"> & { defaultValue: number | null }) {
  return (
    <span className={`relative inline-flex items-center ${className ?? ""}`}>
      <span aria-hidden className="pointer-events-none absolute left-3 text-muted-foreground">
        $
      </span>
      <Input
        {...props}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        defaultValue={defaultValue ?? ""}
        className="h-10 w-full rounded-xl pl-7"
        onChange={(e) => {
          const clean = digitsOnly(e.currentTarget.value);
          if (clean !== e.currentTarget.value) e.currentTarget.value = clean;
        }}
      />
    </span>
  );
}

const chip ="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5";

/**
 * For quote-priced vendors: stands in for a priced package. Pre-filled with
 * suggestions for their category for them to confirm or edit; everything is
 * one tap where it can be.
 */
export function QuoteProfileForm({ providerId, initial, ideas }: { providerId: string; initial: QuoteProfileValues; ideas: string[] }) {
  const [state, action, pending] = useActionState<QuoteProfileState, FormData>(saveQuoteProfile, null);
  const [services, setServices] = useState<string[]>(initial.services);
  const [draft, setDraft] = useState("");
  const [display, setDisplay] = useState<PriceDisplay>(initial.display);
  const add = (s: string) => {
    const v = s.trim();
    if (v.length >= 2 && !services.some((x) => x.toLowerCase() === v.toLowerCase())) setServices([...services, v].slice(0, 12));
  };
  return (
    <form
      // Not the form's action prop: React resets a form after its action
      // finishes, even when it returns an error, which wiped what the vendor
      // had typed. Submitting through a transition keeps their values.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="space-y-5 rounded-2xl border border-border p-4 sm:p-5"
    >
      <input type="hidden" name="providerId" value={providerId} />
      <input type="hidden" name="services" value={services.join("\n")} />
      {initial.suggested && (
        <p className="flex gap-2 rounded-xl bg-secondary p-3 text-sm">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          We&apos;ve suggested these from your category and listing. Check them, change anything, then save.
        </p>
      )}

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What you offer (at least 3)</legend>
        <ul className="flex flex-wrap gap-1.5">
          {services.map((s) => (
            <li key={s} className="inline-flex items-center gap-1 rounded-full bg-secondary px-3 py-1 text-sm">
              {s}
              <button type="button" aria-label={`Remove ${s}`} className="rounded-full p-0.5" onClick={() => setServices(services.filter((x) => x !== s))}>
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input
            aria-label="Add something you offer"
            placeholder="Add your own"
            className="h-10 rounded-xl"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(draft);
                setDraft("");
              }
            }}
          />
          <Button
            type="button"
            variant="raised"
            onClick={() => {
              add(draft);
              setDraft("");
            }}
          >
            Add
          </Button>
        </div>
        {ideas.filter((s) => !services.some((x) => x.toLowerCase() === s.toLowerCase())).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {ideas
              .filter((s) => !services.some((x) => x.toLowerCase() === s.toLowerCase()))
              .slice(0, 8)
              .map((s) => (
                <button key={s} type="button" className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-xs" onClick={() => add(s)}>
                  <Plus className="size-3" aria-hidden /> {s}
                </button>
              ))}
          </div>
        )}
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="qp-needs">What you need to know to send a quote</Label>
        <Input id="qp-needs" name="needs" className="h-10 rounded-xl" defaultValue={initial.needs} placeholder="Date, venue, guest numbers and your style" />
      </div>

      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">How quickly you usually reply</legend>
        <div className="flex flex-wrap gap-2">
          {REPLY_OPTIONS.map((o) => (
            <label key={o.hours} className={chip}>
              <input type="radio" name="replyHours" value={o.hours} defaultChecked={(initial.replyHours ?? 24) === o.hours} className="sr-only" required />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">How customers see your price</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {DISPLAY_OPTIONS.map((o) => (
            <label key={o.value} className="flex cursor-pointer flex-col rounded-xl border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
              <span className="flex items-center gap-2 font-medium">
                <input type="radio" name="display" value={o.value} checked={display === o.value} onChange={() => setDisplay(o.value)} />
                {o.label}
              </span>
              <span className="ml-6 text-xs text-muted-foreground">{o.hint}</span>
            </label>
          ))}
        </div>
        {display === "from" && (
          <div className="space-y-1">
            <Label htmlFor="qp-from">Starting price (dollars)</Label>
            <MoneyInput id="qp-from" name="priceFrom" className="w-36" defaultValue={initial.priceFrom} />
          </div>
        )}
      </fieldset>

      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Typical price range {display === "range" ? "" : "(optional, private)"}</legend>
        <div className="flex items-center gap-2">
          <MoneyInput aria-label="From (dollars)" name="rangeMin" className="w-28" defaultValue={initial.rangeMin} placeholder="from" />
          <span className="text-muted-foreground">to</span>
          <MoneyInput aria-label="To (dollars)" name="rangeMax" className="w-28" defaultValue={initial.rangeMax} placeholder="to" />
        </div>
        {display === "range" ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="publishRange" defaultChecked={initial.rangePublic} className="mt-1" />
            Show this range on my listing (customers will see it as an estimate)
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">Your own figures, kept private. Choose &quot;Estimated range&quot; above to show them.</p>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || services.length < 3}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} {initial.suggested ? "Confirm quote details" : "Save quote details"}
        </Button>
        {services.length < 3 && <span className="text-xs text-muted-foreground">Add {3 - services.length} more</span>}
        {state?.ok && (
          <span role="status" className="flex items-center gap-1 text-sm text-success-text">
            <CheckCircle2 className="size-4" aria-hidden /> Saved
          </span>
        )}
      </div>
      {state?.error && (
        <p role="alert" className="text-sm text-destructive-text">
          {state.error}
        </p>
      )}
    </form>
  );
}
