"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";

// A worker's personal sign-up link with a copy button.
export function WorkerCopyLink({ link }: { link: string }) {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setState("copied");
    } catch {
      setState("error");
    }
    setTimeout(() => setState("idle"), 2000);
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <label htmlFor="worker-link" className="sr-only">
        Your sign-up link
      </label>
      <input
        id="worker-link"
        readOnly
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        className="min-h-11 flex-1 surface-raised rounded-card bg-muted/40 px-3 text-sm"
      />
      <Button type="button" onClick={copy} className="min-h-11">
        {state === "copied" ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        {state === "copied" ? "Copied" : state === "error" ? "Select and copy" : "Copy link"}
      </Button>
    </div>
  );
}
