/** The two small marks a plugin is drawn with: its icon, and a tag. */
import { PuzzleIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/** A plugin's icon: its own picture, else the same puzzle piece for every plugin without one. */
export function PluginTile({ icon, size = "md" }: { icon?: string; size?: "sm" | "md" | "lg" }) {
  const box = cn("shrink-0", size === "lg" ? "size-12" : size === "md" ? "size-9" : "size-7");
  return icon === undefined ? <PuzzleIcon aria-hidden data-plugin-icon="none" strokeWidth={1.5} className={cn("text-text-2", box)} /> : <img src={icon} alt="" data-plugin-icon="own" className={cn("rounded-sm", box)} />;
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
