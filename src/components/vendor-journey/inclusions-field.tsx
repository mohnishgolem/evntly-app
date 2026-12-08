"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cleanInclusions, inclusionsFromText } from "@/lib/package-inclusions";

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * "What's included", one per line, for a package in the listing builder.
 * Keeps the text as typed (blank lines while typing a new one) and reports
 * the cleaned list. If the list changes from outside (a package removed
 * above it), the text follows.
 */
export function InclusionsField({ id, value, onChange }: { id: string; value: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState(() => value.join("\n"));
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    if (!same(inclusionsFromText(text), cleanInclusions(value))) setText(value.join("\n"));
  }
  return (
    <div className="mt-3 space-y-1">
      <Label htmlFor={`${id}-incl`} className="text-xs">
        What&apos;s included (one per line)
      </Label>
      <Textarea
        id={`${id}-incl`}
        rows={3}
        className="rounded-xl"
        placeholder={"5 hours coverage\n200 edited photos\nOnline gallery"}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(inclusionsFromText(e.target.value));
        }}
      />
      <p className="text-xs text-muted-foreground">Customers compare packages by this. You can change it later in Pricing &amp; packages.</p>
    </div>
  );
}
