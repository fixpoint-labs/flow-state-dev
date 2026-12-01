import { ChevronRightIcon } from "lucide-react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { displayName } from "../lib/roster";
import { useDelegatesOpen } from "../lib/delegates-open";
import { cn } from "../lib/utils";

/** How the sidebar names a delegate: capitalized, as the user reads the role. */
export function delegateLabel(worker: RosterEntry): string {
  const name = displayName(worker);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Under the working folder in the sidebar: who the team's lead hands work to,
 * by name. Collapsible so the roster stays in view when you don't need the
 * list.
 */
export function DelegatesSection({ delegates }: { delegates: readonly RosterEntry[] }) {
  const [open, toggle] = useDelegatesOpen();
  if (delegates.length === 0) return null;
  return (
    <section aria-labelledby="sidebar-delegates-heading" data-testid="sidebar-delegates" className="px-4 pb-2">
      <button
        type="button"
        id="sidebar-delegates-heading"
        aria-expanded={open}
        aria-controls="sidebar-delegates-list"
        onClick={toggle}
        className="flex w-full items-center gap-1.5 rounded-sm text-xs font-medium tracking-wide text-text-2 uppercase hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
        Delegates
      </button>
      {open ? (
        <ul id="sidebar-delegates-list" className="mt-1 flex flex-col gap-0.5 pl-5">
          {delegates.map((worker) => (
            <li key={worker.id} data-delegate={worker.id} className="truncate text-sm text-foreground">
              {delegateLabel(worker)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}