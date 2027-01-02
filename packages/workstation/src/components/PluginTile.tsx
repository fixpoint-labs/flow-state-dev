/** The two small marks a plugin is drawn with: its icon in a tile, and a tag. */
import { PuzzleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/** A plugin's icon in a tile: its own picture, else the same puzzle piece for every plugin without one. */
export function PluginTile({ icon, size = "md" }: { icon?: string; size?: "sm" | "md" | "lg" }) {
  const box = size === "lg" ? "size-12" : size === "md" ? "size-9" : "size-7";
  const mark = size === "lg" ? "size-6" : "size-4";
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center justify-center rounded-md border border-border bg-card text-text-2", box)}>
      {icon === undefined ? <PuzzleIcon data-plugin-icon="none" className={mark} /> : <img src={icon} alt="" data-plugin-icon="own" className={cn("rounded-sm", mark)} />}
    </span>
  );
}

/** A small rounded tag: what a plugin adds, or who needs it. */
export function Tag({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "attention" | "danger" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-sm border px-1.5 py-0.5 text-xs whitespace-nowrap",
        tone === "plain" && "border-border-strong text-text-2",
        tone === "attention" && "border-transparent bg-attention font-medium text-attention-foreground",
        tone === "danger" && "border-transparent bg-warning-soft font-medium text-warning-text",
      )}
    >
      {children}
    </span>
  );
}
