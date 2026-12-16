/**
 * The default sidebar's built-in sections' bodies, which the page supplies to its fills as the host library
 * `@flow-state-dev/teammates/sidebar` (`main.tsx`). The `teammatesSidebar` kit's fills
 * (`src/sidebar-fills/`) re-export them, so each built-in section is built, listed and drawn as a plugin's
 * is, while reading the one sidebar the page draws: what {@link SidebarBodiesContext} holds,
 * provided by the sidebar (`WorkersList`).
 */
import { createContext, useContext, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";

/** What the built-in bodies draw from: the sidebar's two groups of teammates, and how it draws a list of them. */
export interface SidebarBodies {
  /** The teammates that hand work on, or everyone while nobody declares delegates. */
  readonly team: readonly RosterEntry[];
  /** The teammates that hand no work on. */
  readonly delegates: readonly RosterEntry[];
  /** The team's name: the team list's label. */
  readonly teamName: string;
  /** `entries` as the sidebar's rows, a list labelled `label`. */
  drawTeammates(label: string, entries: readonly RosterEntry[]): ReactNode;
}

/** The sidebar the built-in bodies draw from; none outside it. */
export const SidebarBodiesContext = createContext<SidebarBodies | undefined>(undefined);

/** The `workers` section: the team list. */
export function WorkersSection(): ReactNode {
  const sidebar = useContext(SidebarBodiesContext);
  return sidebar === undefined ? null : sidebar.drawTeammates(sidebar.teamName, sidebar.team);
}

/** The `contributors` section: the teammates that hand no work on. */
export function ContributorsSection(): ReactNode {
  const sidebar = useContext(SidebarBodiesContext);
  return sidebar === undefined ? null : sidebar.drawTeammates("Contributors", sidebar.delegates);
}
