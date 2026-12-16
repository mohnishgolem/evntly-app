"use client";

import { useState, useTransition } from "react";
import { Copy, Link2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PricingFields } from "@/components/pricing-fields";
import { ListingPreview } from "@/components/vendor-journey/listing-preview";
import { EVENT_TYPES, LAUNCH_CATEGORIES, VENDOR_CATEGORIES } from "@/lib/config";
import {
  adminCorrectOwnerEmail,
  adminLogLinkCopied,
  adminCreateAssistedDraft,
  adminCreateDraftFirstInvite,
  adminMarkCodeSent,
  adminMarkLinkSent,
  adminNewClaimLink,
  adminRejectOwnership,
  adminReplaceOwnershipCode,
  adminRevokeDraft,
  adminVerifyOwnership,
  type AdminDraftState,
} from "@/lib/actions/admin-vendor-drafts";
import { EMPTY_DRAFT, type ListingDraft } from "@/lib/vendor-journey/draft";
import { maskEmail } from "@/lib/vendor-journey/mask";

const categories = VENDOR_CATEGORIES.filter((c) => LAUNCH_CATEGORIES.includes(c.value));

/** The claim link, shown once. The admin sends it themselves. */
function OneTimeLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="rounded-2xl bg-secondary p-4">
      <p className="text-sm font-semibold">Claim link (shown once — copy it now)</p>
      <div className="mt-2 flex gap-2">
        <Input readOnly value={link} className="h-10 rounded-xl font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button
          type="button"
          variant="raised"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              // Clipboard refused (some browsers): the field is selectable instead.
            }
            // Logged as "copied", never as "sent": press Mark sent once it has gone out.
            void adminLogLinkCopied(link);
          }}
        >
          <Copy aria-hidden /> {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Nothing has been sent. Send it to the owner yourself (DM, text or email), then press &quot;Mark sent&quot;. It works for 14 days and can be claimed once. Copying is logged, but only &quot;Mark sent&quot; counts as sent.
        A prepared draft with an owner email can only be saved by that verified email; without one, the listing can&apos;t be approved until the claimant
        types a code you send to the business&apos;s own thread. A vendor&apos;s own draft can be saved by whoever opens the link, so send it only to them.
      </p>
    </div>
  );
}

export function AdminDraftForm() {
  const [draft, setDraft] = useState<ListingDraft>(EMPTY_DRAFT);
  const [email, setEmail] = useState("");
  const [prospectId, setProspectId] = useState("");
  const [emailSource, setEmailSource] = useState<"owner_provided" | "published" | "">("");
  const [businessEmail, setBusinessEmail] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [permissionNote, setPermissionNote] = useState("");
  const [permissionDate, setPermissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [confirm, setConfirm] = useState(false);
  const [pilot, setPilot] = useState(false);
  // Draft-first invite (approved 7 Dec 2026): prepared before the owner is asked.
  const [basis, setBasis] = useState<"owner_yes" | "draft_first_invite">("owner_yes");
  const [contactBasisUrl, setContactBasisUrl] = useState("");
  const [basisNote, setBasisNote] = useState("");
  const [verified, setVerified] = useState(false);
  const [state, setState] = useState<AdminDraftState>(null);
  const [pending, start] = useTransition();
  const update = (p: Partial<ListingDraft>) => setDraft((d) => ({ ...d, ...p }));

  if (state?.link) {
    return (
      <div className="space-y-3">
        <OneTimeLink link={state.link} />
        <Button
          type="button"
          variant="raised"
          onClick={() => {
            setDraft(EMPTY_DRAFT);
            setState(null);
            setConfirm(false);
            setPermissionNote("");
            setEmail("");
            setProspectId("");
            setEmailSource("");
            setBusinessEmail("");
            setEvidenceUrl("");
            setContactBasisUrl("");
            setBasisNote("");
            setVerified(false);
          }}
        >
          Prepare another
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () =>
            setState(
              basis === "draft_first_invite"
                ? await adminCreateDraftFirstInvite({ draft, prospectId, contactBasisUrl, basisNote, businessEmail, businessEmailEvidenceUrl: evidenceUrl, confirmVerified: verified })
                : await adminCreateAssistedDraft({ draft, email, emailSource: emailSource || undefined, prospectId, businessEmail, businessEmailEvidenceUrl: evidenceUrl, permissionNote, permissionDate, confirmPermission: confirm, pilot })
            )
          );
        }}
      >
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="sr-only">How this draft starts</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="ad-basis" checked={basis === "owner_yes"} onChange={() => setBasis("owner_yes")} />
            The owner already said yes
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="ad-basis" checked={basis === "draft_first_invite"} onChange={() => setBasis("draft_first_invite")} />
            Draft-first invite (we haven&apos;t asked them yet)
          </label>
        </fieldset>
        {basis === "owner_yes" ? (
          <fieldset className="space-y-3 rounded-2xl border border-border p-4">
            <legend className="px-1 text-sm font-semibold">Owner&apos;s permission (required)</legend>
            <div className="space-y-1.5">
              <Label htmlFor="ad-email">Owner&apos;s email (optional)</Label>
              <Input id="ad-email" type="email" className="h-10 rounded-xl" value={email} onChange={(e) => setEmail(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                With an email, only that verified address can claim it. Leave blank if you only have their Instagram or website: they&apos;ll prove ownership with
                a code you send to the business&apos;s own thread.
              </p>
            </div>
            {email.trim() && (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Where did this email come from?</legend>
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="ad-email-source" className="mt-1" checked={emailSource === "owner_provided"} onChange={() => setEmailSource("owner_provided")} />
                  The owner gave it to us in our conversation (claiming with it proves ownership)
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="ad-email-source" className="mt-1" checked={emailSource === "published"} onChange={() => setEmailSource("published")} />
                  We found it published (website, directory): you&apos;ll confirm it belongs to the business after they claim
                </label>
              </fieldset>
            )}
            <fieldset className="space-y-1.5 rounded-xl bg-secondary/60 p-3">
              <legend className="px-1 text-sm font-medium">Business email on their website (optional, for verification only)</legend>
              <p className="text-xs text-muted-foreground">
                Lets the owner verify with a code to that address. Only used if it&apos;s on their own website and not Gmail, Outlook, BigPond or similar;
                otherwise you check it. Never used to contact them.
              </p>
              <Input aria-label="Business email" placeholder="hello@theirbusiness.com.au" className="h-10 rounded-xl" value={businessEmail} onChange={(e) => setBusinessEmail(e.target.value)} />
              <Input aria-label="Page where it's published" placeholder="https://theirbusiness.com.au/contact" className="h-10 rounded-xl" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} />
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="ad-prospect">Prospect ID (optional, from Admin → Acquisition)</Label>
              <Input id="ad-prospect" className="h-10 rounded-xl font-mono text-xs" value={prospectId} onChange={(e) => setProspectId(e.target.value.trim())} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ad-perm">How they gave permission</Label>
              <Textarea
                id="ad-perm"
                rows={2}
                required
                className="rounded-xl"
                placeholder="e.g. Instagram DM reply, 24 Nov: 'yes please set it up, use my IG photos'"
                value={permissionNote}
                onChange={(e) => setPermissionNote(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ad-date">Date</Label>
              <Input id="ad-date" type="date" required className="h-10 w-44 rounded-xl" value={permissionDate} onChange={(e) => setPermissionDate(e.target.value)} />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} className="mt-0.5" />
              The business owner said yes to Evntly preparing a private draft for them to review. Everything below comes from them or their own public pages.
            </label>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={pilot} onCheckedChange={(v) => setPilot(v === true)} className="mt-0.5" />
              Claim-first pilot: they claim with one tick and an emailed code (best with the email they gave you above).
            </label>
          </fieldset>
        ) : (
          <fieldset className="space-y-3 rounded-2xl border border-border p-4">
            <legend className="px-1 text-sm font-semibold">Draft-first invite</legend>
            <p className="text-xs text-muted-foreground">
              Private until they claim it. No owner email: they prove ownership with a code sent to the business&apos;s own channel. &quot;Not for
              me&quot; on their link cancels it at once and adds them to do-not-contact. Links last 14 days; unclaimed invites are deleted a week after that.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="ad-df-prospect">Prospect ID (required, from Admin → Beta Vendors)</Label>
              <Input id="ad-df-prospect" required className="h-10 rounded-xl font-mono text-xs" value={prospectId} onChange={(e) => setProspectId(e.target.value.trim())} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ad-df-url">Page where they publish the contact route you&apos;ll use</Label>
              <Input
                id="ad-df-url"
                required
                placeholder="https://www.instagram.com/theirbusiness/"
                className="h-10 rounded-xl"
                value={contactBasisUrl}
                onChange={(e) => setContactBasisUrl(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ad-df-note">Where you&apos;ll send it, and why that route is open</Label>
              <Textarea
                id="ad-df-note"
                rows={2}
                required
                className="rounded-xl"
                placeholder="e.g. IG DM to @theirbusiness; bio says 'DM for enquiries'"
                value={basisNote}
                onChange={(e) => setBasisNote(e.target.value)}
              />
            </div>
            <fieldset className="space-y-1.5 rounded-xl bg-secondary/60 p-3">
              <legend className="px-1 text-sm font-medium">Business email on their website (optional, for verification only)</legend>
              <Input aria-label="Business email" placeholder="hello@theirbusiness.com.au" className="h-10 rounded-xl" value={businessEmail} onChange={(e) => setBusinessEmail(e.target.value)} />
              <Input aria-label="Page where it's published" placeholder="https://theirbusiness.com.au/contact" className="h-10 rounded-xl" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} />
            </fieldset>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={verified} onCheckedChange={(v) => setVerified(v === true)} className="mt-0.5" />
              Everything below comes from their own public pages. No prices they don&apos;t publish, no reviews, no packages, no photos.
            </label>
          </fieldset>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ad-cat">Category</Label>
            <select
              id="ad-cat"
              required
              className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
              value={draft.serviceType}
              onChange={(e) => update({ serviceType: e.target.value })}
            >
              <option value="">Choose…</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ad-name">Business name</Label>
            <Input id="ad-name" required className="h-10 rounded-xl" value={draft.businessName} onChange={(e) => update({ businessName: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ad-city">Base suburb</Label>
            <Input id="ad-city" className="h-10 rounded-xl" value={draft.city} onChange={(e) => update({ city: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ad-ig">Instagram or website</Label>
            <Input id="ad-ig" className="h-10 rounded-xl" value={draft.instagram} onChange={(e) => update({ instagram: e.target.value })} />
          </div>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Events</legend>
          <div className="flex flex-wrap gap-3">
            {EVENT_TYPES.map((t) => (
              <label key={t} className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={draft.eventTypes.includes(t)}
                  onCheckedChange={(v) => update({ eventTypes: v ? [...draft.eventTypes, t] : draft.eventTypes.filter((x) => x !== t) })}
                />
                {t}
              </label>
            ))}
          </div>
        </fieldset>
        <PricingFields idPrefix="ad" value={draft} onChange={(p) => update(p)} required={false} />
        {draft.pricingModel === "quote" && (
          <div className="space-y-3 rounded-xl bg-secondary p-3">
            <p className="text-sm">
              Custom quote: they can submit without a priced package once their quote details are in. Fill these from their own words or
              public pages; the owner checks them and adds their reply time.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="ad-quote-services">What they offer (one per line, 3 or more)</Label>
              <Textarea
                id="ad-quote-services"
                rows={4}
                className="rounded-xl"
                placeholder={"Wedding photography\nEngagement shoots\nPortraits"}
                value={(draft.quoteServices ?? []).join("\n")}
                onChange={(e) => update({ quoteServices: e.target.value.split("\n") })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ad-quote-needs">What they need to know to quote</Label>
              <Input
                id="ad-quote-needs"
                className="h-10 rounded-xl"
                placeholder="Date, venue, hours of coverage"
                value={draft.quoteNeeds ?? ""}
                onChange={(e) => update({ quoteNeeds: e.target.value })}
              />
            </div>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="ad-bio">About (their words; the owner reviews it)</Label>
          <Textarea id="ad-bio" rows={5} className="rounded-xl" value={draft.bio} onChange={(e) => update({ bio: e.target.value, bioSource: "assisted" })} />
        </div>
        <p className="text-xs text-muted-foreground">
          Packages and photos are added by the owner (or by us after they ask, via Setup requests). Prices always come from the owner.
        </p>
        {state?.error && (
          <p role="alert" className="text-sm text-destructive-text">
            {state.error}
          </p>
        )}
        <Button type="submit" disabled={pending || (basis === "owner_yes" ? !confirm : !verified)}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Link2 aria-hidden />} Save private draft and get claim link
        </Button>
      </form>
      <div>
        <p className="mb-2 text-sm font-semibold text-muted-foreground">What the owner will see</p>
        <ListingPreview draft={draft} compact />
      </div>
    </div>
  );
}

export function AdminDraftActions({ id, canRelink, canRevoke = true }: { id: string; canRelink: boolean; canRevoke?: boolean }) {
  const [state, setState] = useState<AdminDraftState>(null);
  const [pending, start] = useTransition();
  const [correcting, setCorrecting] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailNote, setEmailNote] = useState("");
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canRelink && (
          <Button size="sm" variant="raised" disabled={pending} onClick={() => start(async () => setState(await adminNewClaimLink(id)))}>
            New link
          </Button>
        )}
        <Button size="sm" variant="raised" disabled={pending} onClick={() => start(async () => setState(await adminMarkLinkSent(id)))}>
          Mark sent
        </Button>
        {canRevoke && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              if (confirm("Revoke this draft? The claim link stops working.")) start(async () => setState(await adminRevokeDraft(id)));
            }}
          >
            Revoke
          </Button>
        )}
        {canRevoke && canRelink && !correcting && (
          <Button size="sm" variant="ghost" disabled={pending} onClick={() => setCorrecting(true)}>
            Correct owner email
          </Button>
        )}
      </div>
      {canRevoke && canRelink && correcting && !state?.link && (
        <form
          className="space-y-2 rounded-xl bg-secondary p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => setState(await adminCorrectOwnerEmail({ id, email: newEmail, note: emailNote })));
          }}
        >
          <p className="text-xs text-muted-foreground">
            Only with the new address the owner confirmed in our chat. The current link stops working and a new one is made for this email.
          </p>
          <Label htmlFor={`ce-email-${id}`}>Email the owner uses</Label>
          <Input id={`ce-email-${id}`} type="email" required className="h-9 rounded-xl" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
          <Label htmlFor={`ce-note-${id}`}>Where they confirmed it</Label>
          <Input
            id={`ce-note-${id}`}
            required
            className="h-9 rounded-xl"
            placeholder="Messenger, 3 Dec: 'please use jess@studio.com.au'"
            value={emailNote}
            onChange={(e) => setEmailNote(e.target.value)}
          />
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={pending}>
              Cancel old link and make a new one
            </Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setCorrecting(false)}>
              Close
            </Button>
          </div>
        </form>
      )}
      {state?.link && <OneTimeLink link={state.link} />}
      {state?.error && <p className="text-xs text-destructive-text">{state.error}</p>}
    </div>
  );
}

/**
 * The message the admin pastes into the business's own thread. It names the
 * claiming account (masked) so the owner can tell their own claim from
 * someone else's (independent review S1, 1 Dec 2026).
 */
export function codeMessage(businessName: string, code: string, claimant: string) {
  return [
    `Hi ${businessName}, it's Sai from Evntly.`,
    `Your free Evntly listing was just claimed by ${claimant}. If that's you, enter this code on your listing page at evntlyapp.com: EV-${code} (it works for 72 hours).`,
    `Only type it on evntlyapp.com and never send it to anyone, including us. If you don't recognise that account, reply "not me" and we'll remove the claim.`,
  ].join("\n\n");
}

/**
 * A claim waiting for ownership proof.
 *  channel_code: paste the prepared message (with the code) into the thread we
 *    already have with the business's OWN account (the one in the prepared
 *    snapshot, not whatever the claimant typed), then mark it sent. The
 *    claimant confirms by typing the code: no further admin step.
 *  email_review: confirm the claimant's email is on the business's own website.
 */
export function OwnershipCheck({
  id,
  method,
  email,
  businessName,
  code,
  codeSentAt,
  locked = false,
  trust = null,
  claimantEmail = null,
  expired = false,
}: {
  id: string;
  method: "channel_code" | "email_review";
  email?: string | null;
  businessName: string;
  code?: string | null;
  codeSentAt?: string | null;
  locked?: boolean;
  /** The claimant's email, masked in the code message. */
  claimantEmail?: string | null;
  /** Sent more than 72 hours ago (worked out on the server). */
  expired?: boolean;
  /** Business-email verification verdict from the database, if a business email was recorded. */
  trust?: { trusted: boolean; reason: string } | null;
}) {
  const [channel, setChannel] = useState("");
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<AdminDraftState>(null);
  const [pending, start] = useTransition();
  if (state?.success) return <p className="mt-2 text-sm font-medium text-success-text">Done.</p>;
  const message = code ? codeMessage(businessName, code, maskEmail(claimantEmail)) : "";

  return (
    <div className="mt-3 space-y-2">
      {trust && (
        <p className="text-xs">
          <span className="font-medium">Business email:</span>{" "}
          {trust.trusted ? "trusted: the owner can verify with a code to it." : `checked by hand (${trust.reason}).`}
        </p>
      )}
      {method === "channel_code" && !locked ? (
        <>
          <p className="text-xs text-muted-foreground">
            First check in that thread that the owner started a claim. Then paste this into the thread with the business&apos;s own account above (not
            a new account that messages you) and press Mark sent: the code only works once marked sent, for 72 hours. They type it on their page and
            it&apos;s confirmed automatically. A code someone sends <em>to</em> us is never proof.
            {expired ? " This code has expired: make a new one." : codeSentAt ? " Sent already: only resend if they ask." : ""}
          </p>
          <Textarea readOnly rows={5} value={message} className="rounded-xl font-mono text-xs" onFocus={(e) => e.target.select()} />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              type="button"
              variant="raised"
              onClick={async () => {
                await navigator.clipboard.writeText(message);
                setCopied(true);
              }}
            >
              <Copy aria-hidden /> {copied ? "Copied" : "Copy message"}
            </Button>
            <Input
              aria-label="Where you sent it"
              placeholder="Where you sent it, e.g. IG thread with @studio_name"
              className="h-9 max-w-xs rounded-xl"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            />
            <Button
              size="sm"
              type="button"
              disabled={pending || channel.trim().length < 5 || !code || expired}
              onClick={() => start(async () => setState(await adminMarkCodeSent(id, channel, code ?? "")))}
            >
              Mark sent
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                const why = prompt("Why a new code? (e.g. expired, sent to the wrong thread). The old code stops working.");
                if (why) start(async () => setState(await adminReplaceOwnershipCode(id, why)));
              }}
            >
              New code
            </Button>
          </div>
        </>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => setState(await adminVerifyOwnership({ id, channel })));
          }}
        >
          {locked ? (
            <p className="text-xs text-muted-foreground">
              Locked after 5 wrong codes. Confirm it with the owner in the thread with the business&apos;s own account (ask them to confirm they claimed it
              with <span className="font-medium text-foreground">{email}</span>), then verify and say how.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              They signed in with <span className="font-medium text-foreground">{email}</span>, an address we found published. Verify only if it&apos;s on
              the business&apos;s own website (not just a directory) and say where you checked.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <Input
              aria-label="Where you checked"
              placeholder="e.g. on studio.com.au/contact"
              className="h-9 rounded-xl"
              value={channel}
              onChange={(e) => setChannel(e.target.value)}
            />
            <Button size="sm" type="submit" disabled={pending || channel.trim().length < 5}>
              Verify owner
            </Button>
          </div>
        </form>
      )}
      <Button
        size="sm"
        type="button"
        variant="ghost"
        disabled={pending}
        onClick={() => {
          const why = prompt("Why isn't this the owner? (kept in the audit log)");
          if (why) start(async () => setState(await adminRejectOwnership(id, why)));
        }}
      >
        Not the owner
      </Button>
      {state?.error && (
        <p role="alert" className="text-xs text-destructive-text">
          {state.error}
        </p>
      )}
    </div>
  );
}
