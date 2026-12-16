"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Check, CloudCheck, Eye, Loader2, Mail, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CategoryArt } from "@/components/category-art";
import { PricingFields } from "@/components/pricing-fields";
import { SuburbPicker } from "@/components/suburb-picker";
import { ListingPreview } from "@/components/vendor-journey/listing-preview";
import { cn } from "@/lib/utils";
import { EVENT_TYPES, LAUNCH_CATEGORIES, VENDOR_CATEGORIES } from "@/lib/config";
import { packageTemplatesFor } from "@/lib/package-templates";
import { descriptionMinFor } from "@/lib/listing-completion";
import { plainDescription } from "@/lib/vendor-journey/plain-description";
import { analyticsVisitorId, trackVendorJourney } from "@/lib/track-client";
import { funnelParamsFrom } from "@/lib/page-views";
import { InclusionsField } from "@/components/vendor-journey/inclusions-field";
import { emailDraftLink, forgetDraft, saveListingDraft, suggestListingCopy } from "@/lib/actions/vendor-journey";
import {
  BIO_MAX,
  BUILDER_STEPS,
  EMPTY_DRAFT,
  MAX_PACKAGES,
  draftProgress,
  firstOpenStep,
  stepRequired,
  parseDraft,
  readyToSave,
  stepComplete,
  type DraftPackage,
  type ListingDraft,
} from "@/lib/vendor-journey/draft";

// One question per screen, one button. Answers are kept on this device as
// they're typed and on our server (private, behind a secret cookie) each time
// a step is finished, so a vendor can stop, switch devices via an emailed
// link ("Finish later"), or create their account and carry on. No account is
// needed until "Save". Words are kept to the question itself (Dec 2026:
// vendors said the old flow had too much text).

const LOCAL_KEY = "evntly_vendor_draft_v1";
const categories = VENDOR_CATEGORIES.filter((c) => LAUNCH_CATEGORIES.includes(c.value));

type Local = { draft: ListingDraft; step: number; updatedAt: string };

function readLocal(): Local | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "null");
    if (!raw?.draft) return null;
    const step = Number.isInteger(raw.step) && raw.step >= 0 && raw.step < BUILDER_STEPS.length ? raw.step : 0;
    return { draft: parseDraft(raw.draft), step, updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "" };
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

export type BuilderProps = {
  server: { draft: ListingDraft; updatedAt: string; origin: "self" | "assisted" } | null;
  signedIn: boolean;
  startOnReview?: boolean;
  /** Where a signed-out vendor goes to save (passwordless sign-in, or the old sign-up form). */
  signInHref?: string;
};

export function ListingBuilder(props: BuilderProps) {
  const onClient = useSyncExternalStore(noSubscribe, () => true, () => false);
  const initial = useMemo(() => {
    if (!onClient) return null;
    const local = readLocal();
    const server = props.server;
    // A draft our team prepared, or a newer copy from another device, wins.
    if (server && (server.origin === "assisted" || !local || server.updatedAt > local.updatedAt)) {
      return { draft: server.draft, step: props.startOnReview ? BUILDER_STEPS.length - 1 : firstOpenStep(server.draft, { assisted: server.origin === "assisted" }) };
    }
    if (local) return { draft: local.draft, step: local.step };
    return null;
  }, [onClient, props.server, props.startOnReview]);
  return <Builder key={onClient ? "client" : "server"} {...props} initial={initial} persist={onClient} />;
}

function Builder({
  server,
  signedIn,
  signInHref = "/signup?role=vendor",
  initial,
  persist,
}: BuilderProps & { initial: { draft: ListingDraft; step: number } | null; persist: boolean }) {
  const [draft, setDraft] = useState<ListingDraft>(initial?.draft ?? EMPTY_DRAFT);
  const [step, setStep] = useState(initial?.step ?? 0);
  const [saveNote, setSaveNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(initial ? { tone: "ok", text: "Welcome back" } : null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const [saving, startSaving] = useTransition();
  const current = BUILDER_STEPS[step];
  const progress = draftProgress(draft);
  const assisted = server?.origin === "assisted";
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The last description we wrote from their answers: rewritten if they go
  // back and change an answer, as long as they haven't edited it.
  const writtenRef = useRef<string | null>(null);
  // The price we last copied into the starter package from their own
  // starting price: followed if they change it, unless they edited it.
  const priceFillRef = useRef<number | null>(null);
  // The latest answers, for steps that advance on a timer (category tiles).
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  // Every change is kept on this device straight away.
  useEffect(() => {
    if (!persist) return;
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ draft, step, updatedAt: new Date().toISOString() }));
    } catch {
      // Storage blocked: the server copy (after step 2) still works.
    }
  }, [draft, step, persist]);

  // Move focus to the new question (screen readers, and phones scroll to it).
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: false });
  }, [step]);

  const update = (patch: Partial<ListingDraft>) => {
    setDraft((d) => {
      if (!d.serviceType && patch.serviceType) trackVendorJourney("builder_started");
      return { ...d, ...patch };
    });
  };

  function saveToServer(next: ListingDraft) {
    startSaving(async () => {
      // The builder URL's own link tags (src, utm_content) travel with the
      // save, so the post is credited even if this browser lost the cookie.
      const res = await saveListingDraft(next, analyticsVisitorId() ?? undefined, funnelParamsFrom(window.location.search));
      if (!res.ok) setSaveNote({ tone: "warn", text: res.error });
      else if (res.onServer) setSaveNote({ tone: "ok", text: "Saved" });
    });
  }

  function go(to: number) {
    const latest = draftRef.current;
    if (stepComplete(current.id, latest)) trackVendorJourney("builder_step", current.id);
    const target = Math.max(0, Math.min(BUILDER_STEPS.length - 1, to));
    if (BUILDER_STEPS[target].id === "review") trackVendorJourney("builder_preview");
    // The description starts written from their own answers (nothing else),
    // ready to edit, unless they've written or cleared it themselves.
    const untouched = !latest.bio.trim() ? latest.bioSource !== "vendor" : latest.bioSource === "suggested" && latest.bio === writtenRef.current;
    if (BUILDER_STEPS[target].id === "about" && untouched) {
      const bio = plainDescription({ ...latest, notes: "" });
      writtenRef.current = bio;
      draftRef.current = { ...latest, bio, bioSource: "suggested" };
      setDraft((d) => ({ ...d, bio, bioSource: "suggested" }));
    }
    // Their own starting or per-event price is the starter package's price,
    // ready to change. Never an hourly rate: that isn't a package total.
    if (BUILDER_STEPS[target].id === "packages") {
      const withPrice = starterPriceFromBase(draftRef.current, priceFillRef.current);
      if (withPrice) {
        priceFillRef.current = withPrice.filled;
        draftRef.current = { ...draftRef.current, packages: withPrice.packages };
        setDraft((d) => ({ ...d, packages: withPrice.packages }));
      }
    }
    if (target > step) saveToServer(draftRef.current);
    setStep(target);
    window.scrollTo({ top: 0 });
  }

  const required = stepRequired(current.id, draft, { assisted });
  // Every package on screen needs a price. Quote-only vendors may skip the
  // step, but only while none is priced (unpriced ones aren't saved).
  const shownPackages = draft.packages.length ? draft.packages : [null];
  const packagesPriced = shownPackages.every((p) => p != null && isPriced(p));
  const canContinue =
    current.id === "packages"
      ? packagesPriced || (!required && !draft.packages.some(isPriced))
      : !required || stepComplete(current.id, draft);
  const isReview = current.id === "review";
  const ready = readyToSave(draft, { assisted });
  const passwordless = signInHref !== "/signup?role=vendor";
  const saveHref = signedIn ? "/become-a-vendor/save" : signInHref;
  const status = saving ? "Saving…" : (saveNote?.text ?? "Saves as you go");

  return (
    // Fills the screen so the site footer stays below the fold: one question, nothing else.
    <div className="min-h-[100dvh] bg-canvas">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 pt-5 pb-32 sm:px-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:pt-10">
        <div className="min-w-0">
          {/* Back · progress (with a quiet save status) · Finish later */}
          <div className="flex items-center gap-3">
            {step > 0 ? (
              <button type="button" onClick={() => go(step - 1)} aria-label="Back" className="btn-raised flex size-11 shrink-0 items-center justify-center rounded-full">
                <ArrowLeft className="size-5" aria-hidden />
              </button>
            ) : (
              <Link href="/become-a-vendor" aria-label="Back to become a vendor" className="btn-raised flex size-11 shrink-0 items-center justify-center rounded-full">
                <ArrowLeft className="size-5" aria-hidden />
              </Link>
            )}
            <div className="min-w-0 flex-1">
              <div
                className="h-1.5 overflow-hidden rounded-full surface-pressed"
                role="progressbar"
                aria-label="Listing progress"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-full rounded-full [background:var(--gradient-coral)] transition-[width] duration-300" style={{ width: `${Math.max(progress, 4)}%` }} />
              </div>
              <p
                className={cn("mt-1.5 flex items-center gap-1.5 text-xs", saveNote?.tone === "warn" ? "text-destructive-text" : "text-muted-foreground")}
                aria-live="polite"
              >
                {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <CloudCheck className="size-3.5" aria-hidden />}
                {status}
              </p>
            </div>
            {draft.serviceType && (
              <button
                type="button"
                onClick={() => setLaterOpen(true)}
                className="min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold text-foreground underline-offset-2 hover:underline"
              >
                Finish later
              </button>
            )}
          </div>

          {assisted && (
            <p className="mt-4 rounded-2xl bg-secondary p-4 text-[15px] leading-relaxed">
              <span className="font-semibold">Our team prepared this draft with you.</span> Check it and change anything that isn&apos;t right.
            </p>
          )}

          <section className="mt-7" aria-labelledby="step-heading">
            <h1 id="step-heading" ref={headingRef} tabIndex={-1} className="text-[28px] leading-tight font-bold tracking-tight outline-none sm:text-[34px]">
              {isReview ? (ready ? "Here's your listing" : "Almost there") : stepTitle(current.id, draft)}
            </h1>

            <div className="mt-6">
              <StepBody
                id={current.id}
                draft={draft}
                update={update}
                onPicked={() => setTimeout(() => go(step + 1), 180)}
                signedIn={signedIn}
                passwordless={passwordless}
                assisted={assisted}
                goTo={go}
              />
            </div>
          </section>
        </div>

        {/* Desktop: the preview sits beside the questions and updates live. */}
        <aside className="hidden lg:block" aria-label="Live preview">
          <div className="sticky top-24">
            <p className="mb-2 text-sm font-semibold text-muted-foreground">Live preview</p>
            <ListingPreview draft={draft} compact />
          </div>
        </aside>
      </div>

      {/* One thumb-reach bar with the screen's one main action. No tab bar
          on this page (focused journey), so it sits on the bottom edge. The
          ad-consent card floats at the tab-bar height; while it shows
          (--consent-h > 0) the bar moves above it. */}
      <div className="frost fixed inset-x-0 bottom-[calc(var(--consent-h,0px)+min(calc(var(--consent-h,0px)*1000),var(--tabbar-height)))] z-30 border-t border-border/60 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] [--frost-bg:color-mix(in_oklab,var(--background)_92%,transparent)]">
        <div className="mx-auto flex max-w-6xl gap-3">
          {isReview ? (
            ready ? (
              <Button
                size="lg"
                className="flex-1 lg:max-w-xs"
                nativeButton={false}
                render={
                  <Link
                    href={saveHref}
                    onClick={() => {
                      trackVendorJourney("save_clicked");
                      if (assisted) trackVendorJourney("claim_started");
                    }}
                  >
                    Save my listing{signedIn || passwordless ? "" : ": create free account"}
                  </Link>
                }
              />
            ) : (
              <Button size="lg" className="flex-1 lg:max-w-xs" disabled>
                Save my listing
              </Button>
            )
          ) : (
            <>
              <Button
                type="button"
                variant="raised"
                size="lg"
                className="lg:hidden"
                onClick={() => {
                  setPreviewOpen(true);
                  trackVendorJourney("builder_preview");
                }}
              >
                <Eye aria-hidden /> Preview
              </Button>
              <Button type="button" size="lg" className="flex-1 lg:max-w-xs" disabled={!canContinue} onClick={() => go(step + 1)}>
                {canContinue
                  ? required || stepComplete(current.id, draft) || packagesPriced
                    ? "Continue"
                    : "Skip for now"
                  : current.id === "packages"
                    ? "Add a price to continue"
                    : "Continue"}
              </Button>
            </>
          )}
        </div>
      </div>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen}>
        <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-3xl px-4 pb-8">
          <SheetHeader className="px-0">
            <SheetTitle>Your listing preview</SheetTitle>
            <SheetDescription>Only you can see it until it&apos;s approved.</SheetDescription>
          </SheetHeader>
          <ListingPreview draft={draft} compact />
        </SheetContent>
      </Sheet>

      <FinishLaterSheet open={laterOpen} onOpenChange={setLaterOpen} assisted={assisted} />
    </div>
  );
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-medium",
        selected ? "surface-pressed font-semibold ring-2 ring-primary/50" : "btn-raised"
      )}
    >
      {selected && <Check className="size-4 text-primary" aria-hidden />}
      {children}
    </button>
  );
}

function StepBody({
  id,
  draft,
  update,
  onPicked,
  signedIn,
  passwordless,
  assisted,
  goTo,
}: {
  id: (typeof BUILDER_STEPS)[number]["id"];
  draft: ListingDraft;
  update: (p: Partial<ListingDraft>) => void;
  onPicked: () => void;
  signedIn: boolean;
  passwordless: boolean;
  assisted: boolean;
  goTo: (step: number) => void;
}) {
  switch (id) {
    case "category":
      return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {categories.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-pressed={draft.serviceType === c.value}
              onClick={() => {
                // A new category gets its own starter packages.
                update({ serviceType: c.value, packages: draft.serviceType === c.value ? draft.packages : [] });
                onPicked();
              }}
              className={cn(
                "flex min-h-28 flex-col items-start justify-between gap-2 rounded-2xl p-4 text-left text-[16px] font-semibold",
                draft.serviceType === c.value ? "surface-pressed ring-2 ring-primary/50" : "btn-raised"
              )}
            >
              <CategoryArt value={c.value} className="size-10" />
              {c.label}
            </button>
          ))}
        </div>
      );

    case "name":
      return (
        <div className="max-w-md">
          <Label htmlFor="vj-name" className="sr-only">
            Business name
          </Label>
          <Input
            id="vj-name"
            autoFocus
            autoComplete="organization"
            className="h-14 rounded-2xl px-4 text-[20px]"
            placeholder="e.g. Harbourlight Photography"
            value={draft.businessName}
            maxLength={120}
            onChange={(e) => update({ businessName: e.target.value })}
          />
        </div>
      );

    case "location":
      return (
        <div className="max-w-md">
          <Label htmlFor="vj-city" className="sr-only">
            Your suburb
          </Label>
          <SuburbPicker id="vj-city" value={draft} onChange={(loc) => update(loc)} />
        </div>
      );

    case "events":
      return (
        <div className="flex flex-wrap gap-2.5" role="group" aria-label="Events you work (pick any)">
          {EVENT_TYPES.map((t) => {
            const selected = draft.eventTypes.includes(t);
            return (
              <Chip
                key={t}
                selected={selected}
                onClick={() => update({ eventTypes: selected ? draft.eventTypes.filter((v) => v !== t) : [...draft.eventTypes, t] })}
              >
                {t}
              </Chip>
            );
          })}
        </div>
      );

    case "pricing":
      return (
        <div className="max-w-md">
          <PricingFields idPrefix="vj" value={draft} onChange={(p) => update(p)} compact />
        </div>
      );

    case "about":
      return <AboutStep draft={draft} update={update} />;

    case "packages":
      return <PackagesStep draft={draft} update={update} />;

    case "review":
      return <ReviewStep draft={draft} signedIn={signedIn} passwordless={passwordless} assisted={assisted} goTo={goTo} />;
  }
}

function AboutStep({ draft, update }: { draft: ListingDraft; update: (p: Partial<ListingDraft>) => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(() => !!(draft.instagram.trim() || draft.website.trim()));
  const [notes, setNotes] = useState("");
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const minDescription = descriptionMinFor(draft.serviceType);
  const length = draft.bio.trim().length;
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function suggest() {
    setError(null);
    start(async () => {
      const res = await suggestListingCopy(draft, notes);
      if ("error" in res && res.error) setError(res.error);
      else if ("bio" in res && res.bio) setSuggestion(res.bio);
    });
  }

  return (
    <div className="max-w-xl space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="vj-bio" className="sr-only">
          About your business
        </Label>
        <Textarea
          id="vj-bio"
          rows={6}
          maxLength={BIO_MAX}
          className="rounded-2xl text-[16px]"
          placeholder="What you do, your style, and what customers can expect."
          value={draft.bio}
          onChange={(e) => update({ bio: e.target.value, bioSource: "vendor" })}
        />
        <p className="text-xs text-muted-foreground tabular-nums">
          {length > 0 && length < minDescription
            ? `Add a little more: ${minDescription - length} more characters`
            : draft.bioSource === "suggested"
              ? "Written from your answers. Change anything."
              : ""}
        </p>
      </div>

      {!helpOpen ? (
        <Button type="button" variant="raised" onClick={() => setHelpOpen(true)}>
          <Sparkles aria-hidden /> Help me write it
        </Button>
      ) : (
        <div className="rounded-2xl bg-secondary p-4">
          <Label htmlFor="vj-notes">A few words about your business</Label>
          <Textarea
            id="vj-notes"
            autoFocus
            rows={3}
            maxLength={1500}
            className="mt-2 rounded-xl bg-background"
            placeholder="e.g. relaxed, candid style; Indian and Sri Lankan weddings; edited gallery in 3 weeks"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <Button type="button" variant="raised" className="mt-3" disabled={pending || !notes.trim()} onClick={suggest}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />} Write it for me
          </Button>
          {error && <p role="alert" className="mt-2 text-sm text-destructive-text">{error}</p>}
          {suggestion && (
            <div className="mt-4 rounded-xl bg-background p-4">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Suggestion: check it&apos;s accurate</p>
              <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-line">{suggestion}</p>
              <div className="mt-3 flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    update({ bio: suggestion, bioSource: "suggested" });
                    setSuggestion(null);
                    setHelpOpen(false);
                  }}
                >
                  Use this
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSuggestion(null)}>
                  No thanks
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional links: hidden until asked for. */}
      {linksOpen ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="vj-ig">Instagram</Label>
            <Input id="vj-ig" className="h-11 rounded-xl" placeholder="@yourbusiness" value={draft.instagram} maxLength={120} onChange={(e) => update({ instagram: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="vj-web">Website</Label>
            <Input id="vj-web" className="h-11 rounded-xl" inputMode="url" placeholder="yourbusiness.com.au" value={draft.website} maxLength={200} onChange={(e) => update({ website: e.target.value })} />
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setLinksOpen(true)} className="flex min-h-11 items-center gap-1.5 text-[15px] font-medium text-foreground">
          <Plus className="size-4" aria-hidden /> Add Instagram or website
        </button>
      )}
    </div>
  );
}

const fromTemplate = (t: ReturnType<typeof packageTemplatesFor>[number]): DraftPackage => ({
  name: t.name,
  description: t.description,
  price: null,
  includedHours: t.includedHours,
  inclusions: [...t.inclusions],
  approved: false,
});

const isPriced = (p: DraftPackage) => p.price != null && p.price >= 1;

/** "Set your package price" when they charge one price per event. */
function stepTitle(id: (typeof BUILDER_STEPS)[number]["id"], d: ListingDraft): string {
  if (id === "packages" && d.pricingModel === "fixed") return "Set your package price";
  return BUILDER_STEPS.find((s) => s.id === id)?.title ?? "";
}

/**
 * The starter package priced from the vendor's own "from" or per-event price.
 * Only when its price is empty, or still the one we filled in last time (so a
 * changed starting price follows). Never for hourly or quote pricing.
 */
function starterPriceFromBase(d: ListingDraft, lastFilled: number | null): { packages: DraftPackage[]; filled: number } | null {
  if (d.pricingModel !== "fixed" && d.pricingModel !== "from") return null;
  const base = d.basePrice;
  if (base == null || !(base >= 1)) return null;
  const first = d.packages.at(0) ?? packageTemplatesFor(d.serviceType).slice(0, 1).map(fromTemplate).at(0);
  if (!first) return null;
  const untouched = first.price == null || (lastFilled != null && first.price === lastFilled);
  if (!untouched || first.price === base) return null;
  const priced = { ...first, price: base, approved: true };
  return { packages: [priced, ...d.packages.slice(1)], filled: base };
}

function PackagesStep({ draft, update }: { draft: ListingDraft; update: (p: Partial<ListingDraft>) => void }) {
  // One starter package for the category (the most common, first template),
  // unpriced until the vendor sets a price; a price adds it to the listing.
  // "Add another" brings in the next suggestion, then a blank one.
  const templates = packageTemplatesFor(draft.serviceType);
  const packages: DraftPackage[] = draft.packages.length ? draft.packages : templates.slice(0, 1).map(fromTemplate);
  const set = (i: number, patch: Partial<DraftPackage>) => update({ packages: packages.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const next = templates.find((t) => !packages.some((p) => p.name === t.name));
  const blank: DraftPackage = { name: "My package", description: "", price: null, includedHours: null, inclusions: [], approved: false };

  return (
    <div className="max-w-xl space-y-4">
      {draft.pricingModel === "quote" && <p className="text-[15px] text-muted-foreground">Optional. Customers can still ask you for a quote.</p>}
      {packages.map((p, i) => (
        <PackageCard
          key={i}
          index={i}
          pkg={p}
          category={draft.serviceType}
          canRemove={packages.length > 1}
          required={draft.pricingModel !== "quote" || packages.some(isPriced)}
          onChange={(patch) => set(i, patch)}
          onRemove={() => update({ packages: packages.filter((_, j) => j !== i) })}
        />
      ))}
      {packages.length < MAX_PACKAGES && (
        <Button type="button" variant="raised" onClick={() => update({ packages: [...packages, next ? fromTemplate(next) : blank] })}>
          <Plus aria-hidden /> Add another package
        </Button>
      )}
      {draft.pricingModel !== "quote" && (
        // Everything they've entered stays; they can switch back on the pricing question.
        <button
          type="button"
          className="block min-h-11 text-[15px] font-medium text-primary-text underline-offset-2 hover:underline"
          onClick={() => update({ pricingModel: "quote" })}
        >
          Prefer to quote each job instead?
        </button>
      )}
    </div>
  );
}

function PackageCard({
  index,
  pkg: p,
  category,
  canRemove,
  required = false,
  onChange,
  onRemove,
}: {
  index: number;
  pkg: DraftPackage;
  category: string;
  canRemove: boolean;
  required?: boolean;
  onChange: (patch: Partial<DraftPackage>) => void;
  onRemove: () => void;
}) {
  const priced = p.price != null && p.price >= 1;
  const [editIncluded, setEditIncluded] = useState(p.inclusions.length === 0);
  return (
    <div className={cn("surface-raised rounded-2xl p-4", p.approved && priced && "ring-2 ring-primary/40")}>
      <div className="flex items-start gap-2">
        <Input aria-label="Package name" className="h-11 flex-1 rounded-xl text-[16px] font-semibold" value={p.name} maxLength={80} onChange={(e) => onChange({ name: e.target.value })} />
        {canRemove && (
          <button
            type="button"
            aria-label={`Remove ${p.name || "package"}`}
            onClick={onRemove}
            className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {p.description && <p className="mt-2 text-sm text-muted-foreground">{p.description}</p>}
      {editIncluded ? (
        <InclusionsField id={`vj-pkg-${index}`} category={category} value={p.inclusions} onChange={(inclusions) => onChange({ inclusions })} />
      ) : (
        <div className="mt-3 flex items-start justify-between gap-3">
          <ul className="space-y-0.5 text-[15px] text-muted-foreground">
            {p.inclusions.map((item) => (
              <li key={item} className="flex gap-2">
                <Check className="mt-1 size-3.5 shrink-0 text-primary" aria-hidden />
                {item}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setEditIncluded(true)}
            aria-label={`Edit what's included in ${p.name || "this package"}`}
            className="flex min-h-11 shrink-0 items-center gap-1 px-1 text-sm font-medium text-foreground"
          >
            <Pencil className="size-3.5" aria-hidden /> Edit
          </button>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="space-y-1">
        <Label htmlFor={`vj-pkg-${index}`} className="text-xs">
          Your price (AUD) {required && <span className="text-destructive">*</span>}
        </Label>
        <MoneyInput
          id={`vj-pkg-${index}`}
          placeholder="e.g. 900"
          required={required}
          aria-required={required}
          wrapperClassName="w-40"
          className="h-11 rounded-xl"
          value={p.price ?? ""}
          onChange={(e) => {
            const v = e.target.value === "" ? null : Number(e.target.value);
            // A price adds the package to the listing; clearing it takes it off.
            onChange({ price: v, approved: v != null && v >= 1 });
          }}
        />
        </div>
        {priced &&
          (p.approved ? (
            <p className="flex min-h-11 items-center gap-1.5 text-sm font-medium text-success-text" aria-live="polite">
              <Check className="size-4" aria-hidden /> Added to your listing
            </p>
          ) : (
            // A draft from before Dec 2026 where the vendor unticked it.
            <Button type="button" variant="raised" onClick={() => onChange({ approved: true })}>
              Add to my listing
            </Button>
          ))}
      </div>
    </div>
  );
}

function ReviewStep({
  draft,
  signedIn,
  passwordless,
  assisted,
  goTo,
}: {
  draft: ListingDraft;
  signedIn: boolean;
  passwordless: boolean;
  assisted: boolean;
  goTo: (step: number) => void;
}) {
  const ready = readyToSave(draft, { assisted });
  const missing = BUILDER_STEPS.map((s, i) => ({ ...s, i })).filter((s) => stepRequired(s.id, draft, { assisted }) && !stepComplete(s.id, draft))
    .map((s) => (s.id === "packages" ? { ...s, title: "Add a price to your package" } : s));

  return (
    <div className="space-y-5">
      {!ready && (
        <div className="rounded-2xl bg-secondary p-4">
          <p className="font-semibold">A few answers to go</p>
          <ul className="mt-2 space-y-1">
            {missing.map((m) => (
              <li key={m.id}>
                <button type="button" className="min-h-11 text-left text-[15px] font-medium underline underline-offset-2" onClick={() => goTo(m.i)}>
                  {m.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="lg:hidden">
        <ListingPreview draft={draft} />
      </div>

      {ready && (
        <p className="text-[15px] text-muted-foreground">
          Private until we check it. Next: {signedIn ? "add photos" : passwordless ? "sign in and add photos" : "create a free account and add photos"}.
        </p>
      )}
      {!signedIn && ready && !passwordless && (
        <p className="text-sm text-muted-foreground">
          Your draft is saved to the account you create, so you can confirm your email on any device (Mail, Safari or Gmail) and log in
          there to carry on.
        </p>
      )}
    </div>
  );
}

/** Leave and come back: an emailed link to the draft, free setup help, or start again. */
function FinishLaterSheet({ open, onOpenChange, assisted }: { open: boolean; onOpenChange: (open: boolean) => void; assisted: boolean }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-3xl px-4 pb-8 sm:mx-auto sm:max-w-lg">
        <SheetHeader className="px-0">
          <SheetTitle>Finish later</SheetTitle>
          <SheetDescription>Your answers are saved on this device.</SheetDescription>
        </SheetHeader>
        {assisted ? (
          <p className="text-[15px] text-muted-foreground">Come back any time with the link we sent you.</p>
        ) : (
          <EmailLinkForm />
        )}
        <div className="divide-y divide-border border-t border-border">
          <Link href="/become-a-vendor#help" className="flex min-h-12 items-center text-[15px] font-medium">
            Get free help setting it up
          </Link>
          <button
            type="button"
            className="flex min-h-12 w-full items-center text-left text-[15px] font-medium text-muted-foreground"
            onClick={async () => {
              if (!confirm("Start again? This clears your answers on this device.")) return;
              try {
                localStorage.removeItem(LOCAL_KEY);
              } catch {}
              await forgetDraft();
              window.location.reload();
            }}
          >
            Start again
          </button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function EmailLinkForm() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  if (result?.ok) {
    return (
      <p role="status" className="flex gap-2 rounded-2xl bg-secondary p-4 text-[15px]">
        <Mail className="mt-0.5 size-4 shrink-0" aria-hidden /> {result.message}
      </p>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setResult(await emailDraftLink({ email, consent })));
      }}
    >
      <Label htmlFor="vj-email" className="text-[15px] font-semibold">
        Email me a link to finish on any device
      </Label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <Input id="vj-email" type="email" autoComplete="email" required className="h-11 rounded-xl" placeholder="you@business.com.au" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" variant="raised" size="lg" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Mail aria-hidden />} Email me a link
        </Button>
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
        <Checkbox checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
        Email me this one link to my draft. Evntly won&apos;t use this address for anything else.
      </label>
      {result && !result.ok && (
        <p role="alert" className="mt-2 text-sm text-destructive-text">
          {result.message}
        </p>
      )}
    </form>
  );
}
