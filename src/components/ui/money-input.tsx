"use client";

import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { moneyChars } from "@/lib/dollars";

/**
 * A dollar field: the $ sits inside the field and stays there while the
 * vendor types, so they only type the number. Keeps digits (and, with
 * `cents`, one decimal point) as they type; parsers still accept "$1,500".
 * Works controlled (value + onChange) or uncontrolled (defaultValue).
 */
export function MoneyInput({
  className,
  wrapperClassName,
  cents = false,
  onChange,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "inputMode"> & { wrapperClassName?: string; cents?: boolean }) {
  return (
    <span className={cn("relative block", wrapperClassName)}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">
        $
      </span>
      <Input
        {...props}
        type="text"
        inputMode={cents ? "decimal" : "numeric"}
        autoComplete="off"
        className={cn("pl-7 tabular-nums", className)}
        onChange={(e) => {
          const clean = moneyChars(e.currentTarget.value, cents);
          if (clean !== e.currentTarget.value) e.currentTarget.value = clean;
          onChange?.(e);
        }}
      />
    </span>
  );
}
