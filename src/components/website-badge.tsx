"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { websiteBadgeHtml } from "@/lib/website-badge";

// "Find us on Evntly" link for a vendor's own website. Each one is a link
// from a real Sydney business to its Evntly profile, which helps the profile
// and Evntly's category pages show up in Google.
export function WebsiteBadge({ profileUrl }: { profileUrl: string }) {
  const [copied, setCopied] = useState(false);
  const html = websiteBadgeHtml(profileUrl);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(html);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="mx-auto mt-10 max-w-md rounded-xl border border-border/60 p-4">
      <h2 className="font-semibold">Add Evntly to your website</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Paste this into your website&apos;s footer or contact page. Visitors can see your reviews and send you a
        quote request.
      </p>
      <div className="mt-3 flex justify-center rounded-lg bg-muted/40 p-4">
        {/* Preview of what the snippet looks like on their site. */}
        <span dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <textarea
        readOnly
        aria-label="Website code"
        value={html}
        rows={4}
        className="mt-3 w-full resize-none rounded-lg border border-border/60 bg-background p-2 font-mono text-xs"
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button variant="outline" className="mt-2 w-full" onClick={copy}>
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {copied ? "Copied" : "Copy code"}
      </Button>
    </section>
  );
}
