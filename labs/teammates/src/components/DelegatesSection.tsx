import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { displayName } from "../lib/roster";
import { SidebarSection } from "./SidebarSection";

/** How the sidebar names a delegate: capitalized, as the user reads the role. */
export function delegateLabel(worker: RosterEntry): string {
  const name = displayName(worker);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Who the lead hands work to: names only, the first sidebar section. */
export function DelegatesSection({ delegates }: { delegates: readonly RosterEntry[] }) {
  if (delegates.length === 0) return null;
  return (
    <SidebarSection sectionId="delegates" title="Delegates" testId="sidebar-delegates" panelId="sidebar-delegates-list">
      <ul className="flex flex-col gap-0.5 pl-5">
        {delegates.map((worker) => (
          <li key={worker.id} data-delegate={worker.id} className="truncate text-sm text-foreground">
            {delegateLabel(worker)}
          </li>
        ))}
      </ul>
    </SidebarSection>
  );
}