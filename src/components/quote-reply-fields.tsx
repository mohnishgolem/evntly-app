"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { HelpTip } from "@/components/help/help-tip";
import type { QuoteReply } from "@/lib/quote-schemas";

// The vendor's itemised quote: a total price, plus the details customers
// compare quotes on. Only the price is required; the rest is progressive
// disclosure. Shared by the reply to a request (VendorQuoteResponse) and the
// quote link form (QuoteLinkForm), so both send the same QuoteReply.

export type QuoteReplyForm = {
  amount: string;
  coverageHours: string;
  travelFee: string;
  deposit: string;
  deliveryDays: string;
  inclusions: string;
  cancellationTerms: string;
  description: string;
  note: string;
};

/** "" → null; "$1,200" → 1200; junk → NaN (caught before sending). */
function num(raw: string) {
  const clean = raw.replace(/[$,\s]/g, "");
  return clean ? Number(clean) : null;
}

export function useQuoteReplyForm(estimatedHours?: number | null) {
  const [form, setForm] = useState<QuoteReplyForm>({
    amount: "",
    coverageHours: estimatedHours ? String(estimatedHours) : "",
    travelFee: "",
    deposit: "",
    deliveryDays: "",
    inclusions: "",
    cancellationTerms: "",
    description: "",
    note: "",
  });
  const set = (key: keyof QuoteReplyForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  return { form, set };
}

/** The form as a QuoteReply, or the message to show when a number is wrong. */
export function toQuoteReply(form: QuoteReplyForm): { reply: QuoteReply } | { error: string } {
  const amount = num(form.amount);
  const values = {
    coverageHours: num(form.coverageHours),
    travelFee: num(form.travelFee),
    deposit: num(form.deposit),
    deliveryDays: num(form.deliveryDays),
  };
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return { error: "Enter your total price." };
  if (Object.values(values).some((v) => v != null && !Number.isFinite(v))) return { error: "Check the numbers you entered." };
  return {
    reply: {
      amount,
      ...values,
      deliveryDays: values.deliveryDays == null ? null : Math.round(values.deliveryDays),
      inclusions: form.inclusions
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      cancellationTerms: form.cancellationTerms,
      description: form.description,
    },
  };
}

export function QuoteReplyFields({
  idPrefix,
  form,
  set,
  defaultOpen = false,
}: {
  idPrefix: string;
  form: QuoteReplyForm;
  set: (key: keyof QuoteReplyForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  defaultOpen?: boolean;
}) {
  const [details, setDetails] = useState(defaultOpen);
  const id = (k: string) => `${idPrefix}-${k}`;
  return (
    <>
      <div className="grid grid-cols-2 items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor={id("amount")}>Total price (AUD)</Label>
          <MoneyInput cents required className="h-11 md:h-9" id={id("amount")} value={form.amount} onChange={set("amount")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={id("hours")}>Hours of coverage</Label>
          <Input className="h-11 md:h-9" id={id("hours")} inputMode="decimal" placeholder="—" value={form.coverageHours} onChange={set("coverageHours")} />
        </div>
      </div>

      <button
        type="button"
        onClick={() => setDetails((d) => !d)}
        aria-expanded={details}
        className="flex min-h-11 items-center gap-1 text-left text-sm font-medium"
      >
        <ChevronDown className={details ? "size-4 shrink-0 rotate-180 transition-transform" : "size-4 shrink-0 transition-transform"} aria-hidden />
        {details ? "Fewer details" : "Add inclusions, deposit and terms"}
      </button>

      {details && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor={id("travel")} className="text-xs">Travel (in total)</Label>
              <MoneyInput cents className="h-11 md:h-9" id={id("travel")} placeholder="0" value={form.travelFee} onChange={set("travelFee")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id("deposit")} className="text-xs">Deposit</Label>
              <MoneyInput cents className="h-11 md:h-9" id={id("deposit")} value={form.deposit} onChange={set("deposit")} />
            </div>
            <div className="space-y-1">
              <Label htmlFor={id("delivery")} className="text-xs">Delivery (days)</Label>
              <Input className="h-11 md:h-9" id={id("delivery")} inputMode="numeric" placeholder="—" value={form.deliveryDays} onChange={set("deliveryDays")} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("incl")}>What&apos;s included (one per line)</Label>
            <Textarea id={id("incl")} rows={3} value={form.inclusions} onChange={set("inclusions")} />
          </div>
          <div className="space-y-1">
            <Label htmlFor={id("desc")}>Service description</Label>
            <Textarea id={id("desc")} rows={2} maxLength={2000} value={form.description} onChange={set("description")} />
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Label htmlFor={id("cancel")}>Cancellation terms</Label>
              <HelpTip label="About cancellation terms" article="cancel-a-booking">
                What happens to the deposit and price if either side cancels. Customers are asked to read these before
                accepting, and they apply if the booking is cancelled.
              </HelpTip>
            </div>
            <Textarea
              id={id("cancel")}
              rows={2}
              maxLength={2000}
              placeholder="e.g. Deposit refundable up to 30 days before the event"
              value={form.cancellationTerms}
              onChange={set("cancellationTerms")}
            />
          </div>
        </div>
      )}
    </>
  );
}
