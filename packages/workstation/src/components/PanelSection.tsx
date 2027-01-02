/**
 * One collapsible section of a teammate's panel (the Tasks tab's *Running*,
 * *Waiting on You*…, the PRs tab's *Open* and *Merged or closed*): a heading
 * button with a chevron, the label and a count that opens or closes it, an
 * optional action beside it, and its content while open. The list inside is
 * the caller's; its id is {@link panelSectionListId}, which the heading
 * controls.
 */
import type { ReactNode } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "../lib/utils";

/** The id of the list a section's heading controls. */
export const panelSectionListId = (id: string) => `${id}-list`;

export function PanelSection({
  id,
  label,
  marker,
  count,
  open,
  onToggle,
  actions,
  section,
  children,
}: {
  /** The heading's id; the section is labelled by it. */
  id: string;
  label: string;
  /** Drawn before the label, such as the yellow dot on *Waiting on You*. */
  marker?: ReactNode;
  count: number | string;
  open: boolean;
  onToggle: () => void;
  /** Drawn beside the heading, such as *Clear* on *Failed*. */
  actions?: ReactNode;
  /** Its `data-section` mark, when the caller's tests or styles look for one. */
  section?: string;
  /** The list and its paging control, drawn while open. */
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} data-section={section} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          id={id}
          aria-expanded={open}
          aria-controls={panelSectionListId(id)}
          onClick={onToggle}
          className="flex items-center gap-1.5 rounded-sm text-xs font-medium text-text-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
          {marker}
          {label}
          <span className="font-mono font-normal text-text-3 tabular-nums">{count}</span>
        </button>
        {actions}
      </div>
      {open ? children : null}
    </section>
  );
}
