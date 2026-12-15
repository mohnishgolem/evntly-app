"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminCreateDiscountCode, adminSetDiscountCodeActive, adminSetReferralSettings } from "@/lib/actions/discounts";

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" className="text-sm text-destructive-text">
      {text}
    </p>
  );
}

function toIso(v: FormDataEntryValue | null) {
  const s = typeof v === "string" ? v : "";
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : "";
}

export function CreateDiscountCodeForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [kind, setKind] = useState<"fixed" | "percent">("fixed");
  const [firstBookingOnly, setFirstBookingOnly] = useState(false);

  function submit(form: HTMLFormElement) {
    const f = new FormData(form);
    setError(null);
    setDone(false);
    startTransition(async () => {
      const res = await adminCreateDiscountCode({
        code: String(f.get("code") ?? ""),
        kind,
        value: String(f.get("value") ?? ""),
        minTotal: String(f.get("minTotal") ?? "0") || "0",
        maxRedemptions: String(f.get("maxRedemptions") ?? ""),
        firstBookingOnly,
        // datetime-local is the browser's own time (Sydney for Sai): send it as an instant.
        startsAt: toIso(f.get("startsAt")),
        expiresAt: toIso(f.get("expiresAt")),
        note: String(f.get("note") ?? ""),
      });
      if (res?.error) setError(res.error);
      else {
        setDone(true);
        form.reset();
        setFirstBookingOnly(false);
        router.refresh();
      }
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit(e.currentTarget);
      }}
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="grid gap-1.5">
        <Label htmlFor="dc-code">Code</Label>
        <Input id="dc-code" name="code" required maxLength={24} autoCapitalize="characters" className="uppercase" placeholder="SUMMER20" />
      </div>
      <div className="grid gap-1.5">
        <span className="text-sm font-medium">Type</span>
        <div className="flex gap-2" role="radiogroup" aria-label="Discount type">
          {(["fixed", "percent"] as const).map((k) => (
            <Button key={k} type="button" size="sm" variant={kind === k ? "default" : "outline"} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
              {k === "fixed" ? "Dollars off" : "Percent off"}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-value">{kind === "fixed" ? "Amount ($)" : "Percent (%)"}</Label>
        <Input id="dc-value" name="value" required inputMode="decimal" placeholder={kind === "fixed" ? "20" : "5"} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-min">Minimum booking total ($)</Label>
        <Input id="dc-min" name="minTotal" inputMode="decimal" placeholder="0" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-max">Total uses (blank = no limit)</Label>
        <Input id="dc-max" name="maxRedemptions" inputMode="numeric" placeholder="50" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-note">Note (only you see it)</Label>
        <Input id="dc-note" name="note" maxLength={300} placeholder="Facebook group post, Dec" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-start">Starts (optional)</Label>
        <Input id="dc-start" name="startsAt" type="datetime-local" />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="dc-end">Ends (optional)</Label>
        <Input id="dc-end" name="expiresAt" type="datetime-local" />
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
        <Checkbox checked={firstBookingOnly} onCheckedChange={(v) => setFirstBookingOnly(v === true)} />
        First booking through Evntly only
      </label>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <Button type="submit" disabled={pending} className="self-start">
          Create code
        </Button>
        <ErrorLine text={error} />
        {done && (
          <p role="status" className="text-sm text-muted-foreground">
            Code created.
          </p>
        )}
      </div>
    </form>
  );
}

export function DiscountCodeToggle({ codeId, active }: { codeId: string; active: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const res = await adminSetDiscountCodeActive(codeId, !active);
            if (res?.error) setError(res.error);
            router.refresh();
          })
        }
      >
        {active ? "Switch off" : "Switch on"}
      </Button>
      <ErrorLine text={error} />
    </div>
  );
}

export function ReferralSettingsForm({
  enabled,
  friendDollars,
  rewardDollars,
  minTotalDollars,
}: {
  enabled: boolean;
  friendDollars: number;
  rewardDollars: number;
  minTotalDollars: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [on, setOn] = useState(enabled);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setError(null);
        startTransition(async () => {
          const res = await adminSetReferralSettings({
            enabled: on,
            friendDollars: String(f.get("friend") ?? ""),
            rewardDollars: String(f.get("reward") ?? ""),
            minTotalDollars: String(f.get("min") ?? ""),
          });
          if (res?.error) setError(res.error);
          router.refresh();
        });
      }}
      className="grid gap-4 sm:grid-cols-3"
    >
      <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-3">
        <Checkbox checked={on} onCheckedChange={(v) => setOn(v === true)} />
        Referrals on (links work, welcome discounts and credit rewards apply)
      </label>
      <div className="grid gap-1.5">
        <Label htmlFor="rf-friend">Friend&apos;s welcome discount ($)</Label>
        <Input id="rf-friend" name="friend" inputMode="decimal" defaultValue={friendDollars} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="rf-reward">Referrer&apos;s credit ($)</Label>
        <Input id="rf-reward" name="reward" inputMode="decimal" defaultValue={rewardDollars} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="rf-min">Minimum first booking ($)</Label>
        <Input id="rf-min" name="min" inputMode="decimal" defaultValue={minTotalDollars} />
      </div>
      <div className="flex flex-col gap-2 sm:col-span-3">
        <Button type="submit" disabled={pending} className="self-start">
          Save referral settings
        </Button>
        <ErrorLine text={error} />
      </div>
    </form>
  );
}
