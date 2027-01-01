/** An on/off switch: a button with `role="switch"`, drawn as the sidebar's *Notify me* switch is. */
import { cn } from "../lib/utils";

export function Toggle({ on, onChange, label, disabled = false, className }: { on: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-[18px] w-8 shrink-0 rounded-full border transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        on ? "border-brand bg-brand" : "border-border-strong bg-accent",
        className,
      )}
    >
      <span aria-hidden className={cn("absolute top-1/2 size-3 -translate-y-1/2 rounded-full transition-all", on ? "left-[15px] bg-brand-foreground" : "left-0.5 bg-text-3")} />
    </button>
  );
}
