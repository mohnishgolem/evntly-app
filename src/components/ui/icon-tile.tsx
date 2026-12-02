import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: { tile: "size-9 rounded-[0.8rem]", icon: "size-[18px]" },
  md: { tile: "size-11 rounded-[0.95rem]", icon: "size-5" },
  lg: { tile: "size-14 rounded-[1.1rem]", icon: "size-7" },
} as const;

/**
 * Evntly's 3D icon: a glossy tile standing on a ledge, with the icon in it.
 * `tone="coral"` for the one highlighted action in a group, otherwise
 * neutral with a coral icon. Decorative: the visible label names the action.
 */
export function IconTile({
  icon: Icon,
  size = "sm",
  tone = "neutral",
  className,
}: {
  icon: LucideIcon;
  size?: keyof typeof SIZES;
  tone?: "neutral" | "coral";
  className?: string;
}) {
  const s = SIZES[size];
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center", s.tile, tone === "coral" ? "tile-coral-3d" : "tile-3d", className)}
    >
      <Icon className={cn(s.icon, tone === "coral" ? "text-white" : "text-primary-text")} strokeWidth={1.9} />
    </span>
  );
}
