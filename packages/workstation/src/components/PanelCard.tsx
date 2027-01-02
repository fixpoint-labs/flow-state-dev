/**
 * One card of the right panel that opens something in the sheet beside it: a task's card on
 * *Tasks*, and a plugin tab's `SheetItem`. A click opens it there, or closes it when it is the
 * open one. The open one is ringed, with a mark pointing at the sheet. `anchor` says the panel
 * shows it, so the sheet docks beside the panel while the card is drawn (`task-anchors`).
 */
import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { RailTip } from "./RailTip";

/** The card's frame: the button, its ring and mark when it is the open one, and its anchor. */
export function PanelCard({ open, label, onClick, anchor, className, data, tip, children }: {
  /** It is the one open in the sheet. */
  open: boolean;
  /** Its accessible name, when its text isn't one. */
  label?: string;
  onClick: () => void;
  /** Its `TaskAnchor` or `SheetAnchor`. */
  anchor: ReactNode;
  className?: string;
  /** `data-*` attributes for the button. */
  data?: Readonly<Record<`data-${string}`, string>>;
  /** What pointing at it, or focusing it, shows beside the panel; inside `RailTips`. */
  tip?: { label: string; hint?: string; note?: string };
  children: ReactNode;
}) {
  const card = (
    <button
      type="button"
      aria-current={open ? "true" : undefined}
      aria-label={label}
      onClick={onClick}
      {...data}
      className={cn(
        "relative flex w-full flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-left shadow-(--shadow-card) transition-colors hover:border-border-strong focus-visible:outline-2 focus-visible:outline-ring",
        // The one open in the sheet beside the panel: ringed, with a mark pointing at the sheet.
        open && "border-info ring-1 ring-info",
        className,
      )}
    >
      {anchor}
      {open ? <span aria-hidden data-open-mark className="absolute top-1/2 -left-2 -translate-y-1/2 border-y-[5px] border-r-[6px] border-y-transparent border-r-info" /> : null}
      {children}
    </button>
  );
  return tip === undefined ? card : <RailTip side="left" {...tip}>{card}</RailTip>;
}
