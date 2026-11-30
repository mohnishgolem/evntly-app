"use client";

import { useActionState, useState } from "react";
import { CheckCircle2, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { saveQuoteProfile, type QuoteProfileState } from "@/lib/actions/quote-profile";

export type QuoteProfileValues = {
  services: string[];
  needs: string;
  replyHours: number | null;
  rangeMin: number | null;
  rangeMax: number | null;
};

const REPLY_OPTIONS = [
  { hours: 4, label: "Within a few hours" },
  { hours: 24, label: "Within 24 hours" },
  { hours: 48, label: "Within 2 days" },
  { hours: 72, label: "Within 3 days" },
];

/** For quote-priced vendors: stands in for a priced package. */
export function QuoteProfileForm({ providerId, initial, suggestions }: { providerId: string; initial: QuoteProfileValues; suggestions: string[] }) {
  const [state, action, pending] = useActionState<QuoteProfileState, FormData>(saveQuoteProfile, null);
  const [services, setServices] = useState(initial.services.join("\n"));
  const listed = new Set(services.split(/\n|,/).map((s) => s.trim().toLowerCase()));
  return (
    <form action={action} className="space-y-4 rounded-2xl border border-border p-4 sm:p-5">
      <input type="hidden" name="providerId" value={providerId} />
      <div className="space-y-1.5">
        <Label htmlFor="qp-services">What you offer (at least 3, one per line)</Label>
        <Textarea
          id="qp-services"
          name="services"
          rows={4}
          className="rounded-xl"
          placeholder={"Ceremony styling\nArbours and backdrops\nTable centrepieces"}
          value={services}
          onChange={(e) => setServices(e.target.value)}
        />
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestions
              .filter((s) => !listed.has(s.toLowerCase()))
              .slice(0, 8)
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs"
                  onClick={() => setServices((v) => (v.trim() ? `${v.trim()}\n${s}` : s))}
                >
                  <Plus className="size-3" aria-hidden /> {s}
                </button>
              ))}
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="qp-needs">What you need to know to send a quote</Label>
        <Input id="qp-needs" name="needs" className="h-10 rounded-xl" defaultValue={initial.needs} placeholder="Date, venue, guest numbers and your style" />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">How quickly you usually reply</legend>
        <div className="flex flex-wrap gap-2">
          {REPLY_OPTIONS.map((o) => (
            <label key={o.hours} className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-sm has-[:checked]:border-primary">
              <input type="radio" name="replyHours" value={o.hours} defaultChecked={initial.replyHours === o.hours} required />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Typical price range (optional, private for now)</legend>
        <div className="flex items-center gap-2">
          <Input aria-label="From (dollars)" name="rangeMin" inputMode="numeric" className="h-10 w-28 rounded-xl" defaultValue={initial.rangeMin ?? ""} placeholder="$ from" />
          <span className="text-muted-foreground">to</span>
          <Input aria-label="To (dollars)" name="rangeMax" inputMode="numeric" className="h-10 w-28 rounded-xl" defaultValue={initial.rangeMax ?? ""} placeholder="$ to" />
        </div>
        <p className="text-xs text-muted-foreground">Your own figures. We don&apos;t show them to customers yet.</p>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />} Save quote details
        </Button>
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
