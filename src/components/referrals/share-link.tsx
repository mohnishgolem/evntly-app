"use client";

import { useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// One link, shared the way the phone shares things (the system share sheet)
// where it can, otherwise copied. The link is shown too, for copying by hand.
export function ShareLink({ link, text, label, id }: { link: string; text: string; label: string; id: string }) {
  const [state, setState] = useState<"copied" | "error" | null>(null);

  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text, url: link });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    const ok = await copyText(text);
    setState(ok ? "copied" : "error");
    setTimeout(() => setState(null), 2000);
  }

  async function copyLink() {
    const ok = await copyText(link);
    setState(ok ? "copied" : "error");
    setTimeout(() => setState(null), 2000);
  }

  return (
    <div className="flex flex-col gap-2">
      <Button size="lg" onClick={share} className="w-full">
        <Share2 aria-hidden />
        {label}
      </Button>
      <div className="flex gap-2">
        <label htmlFor={id} className="sr-only">
          Your link
        </label>
        <input
          id={id}
          readOnly
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="min-h-11 min-w-0 flex-1 rounded-full bg-muted px-4 text-sm ring-1 ring-border"
        />
        <Button variant="outline" onClick={copyLink} className="min-h-11" aria-label="Copy link">
          {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
        {state === "copied" ? "Copied." : state === "error" ? "Couldn't copy. Select the link and copy it." : ""}
      </p>
    </div>
  );
}
