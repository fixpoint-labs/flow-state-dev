/**
 * The Workstation mark: one figure above, a line down to three below, as an
 * org chart reads. Drawn in `currentColor`, so it takes the text colour
 * around it in either theme. `index.html` carries the same shape as the
 * tab's icon; change both together.
 */

import { cn } from "@/lib/utils";

/** The Workstation mark, sized by `className` (default `size-7`). */
export function WorkstationLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-7 shrink-0", className)}
    >
      <circle cx="12" cy="5" r="3" />
      <path d="M12 8v4M5 12h14M5 12v4M12 12v4M19 12v4" />
      <g fill="currentColor" stroke="none">
        <circle cx="5" cy="18.5" r="2" />
        <circle cx="12" cy="18.5" r="2" />
        <circle cx="19" cy="18.5" r="2" />
      </g>
    </svg>
  );
}
