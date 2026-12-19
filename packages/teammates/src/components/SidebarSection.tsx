import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useSidebarSectionOpen } from "../lib/sidebar-sections";
import { cn } from "../lib/utils";

const HEADING =
  "flex w-full items-center gap-1.5 rounded-sm text-xs font-medium tracking-wide text-text-2 uppercase hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/**
 * One collapsible block in the open sidebar: a titled header and content you
 * show only while it is expanded (folded, it stays mounted). Sections beside the teammate list share
 * this shell; each keeps its own open state in the browser.
 */
export function SidebarSection({
  sectionId,
  title,
  defaultOpen = true,
  testId,
  panelId,
  folded,
  children,
}: {
  sectionId: string;
  title: string;
  defaultOpen?: boolean;
  testId?: string;
  /** Id of the region the header's `aria-controls` names; defaults from `sectionId`. */
  panelId?: string;
  /** Drawn beside the title while folded: what the hidden content would say. */
  folded?: ReactNode;
  children: ReactNode;
}) {
  const [open, toggle] = useSidebarSectionOpen(sectionId, defaultOpen);
  const region = panelId ?? `sidebar-section-${sectionId}`;
  const heading = `sidebar-section-${sectionId}`;
  return (
    <section aria-labelledby={heading} data-testid={testId} data-sidebar-section={sectionId} className="mt-3 px-2 pb-2">
      <button type="button" id={heading} aria-expanded={open} aria-controls={region} onClick={toggle} className={HEADING}>
        <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
        {title}
        {open ? null : folded}
      </button>
      {/* Folded, the content stays mounted and hidden, so what it draws keeps reporting. */}
      <div id={region} hidden={!open} className="mt-1">
        {children}
      </div>
    </section>
  );
}