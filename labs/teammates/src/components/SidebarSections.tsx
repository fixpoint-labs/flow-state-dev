import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { DelegatesSection } from "./DelegatesSection";

/**
 * Collapsible blocks above the teammate list while the sidebar is open.
 * Delegates is the first section; others join here without changing the list.
 */
export function SidebarSections({ delegates }: { delegates: readonly RosterEntry[] }) {
  return <DelegatesSection delegates={delegates} />;
}