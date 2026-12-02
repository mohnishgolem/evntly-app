"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isValidAbn } from "@/lib/abn";
import { lookupAbn, saveListingAbn } from "@/lib/actions/claim-flow";
import type { AbnDetails } from "@/lib/abn-lookup";
import type { AbnCandidate } from "@/lib/vendor-journey/draft";

// Finish page, for a listing saved from a claim before its ABN: the same
// questions the save form used to ask, now one step on the checklist.
export function AbnCard({ providerId, candidate = null }: { providerId: string; candidate?: AbnCandidate | null }) {
  // A candidate our team found (their own site or ABN Lookup) is filled in
  // for them to check; it only becomes their ABN when THEY press Save.
  const [abn, setAbn] = useState(candidate?.abn ?? "");
  const [gst, setGst] = useState(false);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ok = isValidAbn(abn);
  const digits = abn.replace(/\D/g, "");
  // The registered name to confirm (only when ABN Lookup is on; never blocks saving).
  const [lookup, setLookup] = useState<{ for: string; d: AbnDetails } | null>(null);
  const found = lookup && lookup.for === digits && ok ? lookup.d : null;
  useEffect(() => {
    if (!ok) return;
    let live = true;
    lookupAbn(digits)
      .then((d) => {
        if (!live || !d) return;
        setLookup({ for: digits, d });
        if (d.gst) setGst(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [ok, digits]);

  return (
    <section id="abn" aria-labelledby="abn-heading" className="scroll-mt-24 rounded-2xl border-2 border-primary/30 p-4 sm:p-5">
      <h2 id="abn-heading" className="text-lg font-semibold">
        Your ABN
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Every Evntly vendor needs one before their listing is reviewed. It&apos;s shown on your listing and invoices.</p>
      {candidate && abn.replace(/\D/g, "") === candidate.abn && (
        <p role="note" className="mt-3 rounded-xl bg-secondary p-3 text-sm">
          We found this ABN{candidate.entityName ? <> registered to <span className="font-semibold">{candidate.entityName}</span></> : null}
          {candidate.foundAt ? <> ({/^https?:\/\//.test(candidate.foundAt) ? "on your website" : candidate.foundAt})</> : null}. Check it&apos;s yours, then press
          Save ABN. If it isn&apos;t, replace it with your own.
        </p>
      )}
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          start(async () => {
            const res = await saveListingAbn(providerId, { abn, gstRegistered: gst, phone });
            if (res?.error) setError(res.error);
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="finish-abn">ABN</Label>
          <Input
            id="finish-abn"
            className="h-12 rounded-xl text-[17px]"
            inputMode="numeric"
            autoComplete="off"
            placeholder="11 digits"
            value={abn}
            onChange={(e) => setAbn(e.target.value)}
            aria-invalid={digits.length >= 11 && !ok}
            aria-describedby="finish-abn-help"
          />
          <p id="finish-abn-help" className="text-xs text-muted-foreground">
            {digits.length >= 11 && !ok ? "That doesn't look like a valid ABN. Check it at abr.business.gov.au." : "No ABN yet? Applying is free at abr.gov.au."}
          </p>
          {found && (
            <p role="status" className={`rounded-xl p-3 text-sm ${found.active ? "bg-secondary" : "bg-destructive/10 text-destructive-text"}`}>
              Registered to <span className="font-semibold">{found.name}</span>
              {found.state ? ` (${found.state}${found.postcode ? ` ${found.postcode}` : ""})` : ""}.{" "}
              {found.active ? (found.gst ? "Active, registered for GST." : "Active.") : "This ABN isn't active. Check it at abr.business.gov.au."}
            </p>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={gst} onCheckedChange={(v) => setGst(v === true)} className="mt-0.5" />
          I&apos;m registered for GST
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="finish-phone">Phone (optional, not shown publicly)</Label>
          <Input id="finish-phone" className="h-11 rounded-xl" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        )}
        <Button type="submit" disabled={!ok || pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save ABN
        </Button>
      </form>
    </section>
  );
}
