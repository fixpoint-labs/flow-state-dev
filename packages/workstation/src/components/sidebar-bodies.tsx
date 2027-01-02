/**
 * The default sidebar's built-in sections' bodies, which the page supplies to its fills as the host library
 * `@flow-state-dev/workstation/sidebar` (`main.tsx`). The `workstationSidebar` kit's fills
 * (`src/sidebar-fills/`) re-export them, so each built-in section is built, listed and drawn as a plugin's
 * is, while reading the one sidebar the page draws: what {@link SidebarBodiesContext} holds,
 * provided by the sidebar (`WorkersList`). *Sessions* draws the same bodies over its own list.
 */
import { createContext, useContext, type ReactNode } from "react";
import type { RosterEntry } from "@flow-state-dev/workforce/browser";
import { Loading } from "../../plugin-ui/parts";
import type { TeammateListKey, teammateLists } from "../lib/roster";

/** What the built-in bodies draw from: one list of teammates, and how the sidebar draws rows. */
export interface SidebarBodies {
  readonly list: ReturnType<typeof teammateLists>[TeammateListKey];
  /** What the list is called: the label of its rows. */
  readonly title: string;
  /** Said in place of rows while none of the user's own team is in the list; empty until the roster is read. */
  readonly empty: string;
  /** `entries` as the sidebar's rows, a list labelled `label`. */
  drawWorkstation(label: string, entries: readonly RosterEntry[]): ReactNode;
}

/** The list the built-in bodies draw from; none outside the sidebar. */
export const SidebarBodiesContext = createContext<SidebarBodies | undefined>(undefined);

/** The `workers` section: the user's own team in the list. */
export function WorkersSection(): ReactNode {
  const sidebar = useContext(SidebarBodiesContext);
  if (sidebar === undefined) return null;
  if (sidebar.empty === "") return <div className="px-2 py-1"><Loading label="Loading the team" /></div>;
  if (sidebar.list.own.length === 0) return <p className="px-2 py-1 text-xs text-text-3">{sidebar.empty}</p>;
  return sidebar.drawWorkstation(sidebar.title, sidebar.list.own);
}

/** The `plugins` section: the teammates each plugin added to the list, under its name. */
export function PluginTeammatesSection(): ReactNode {
  const sidebar = useContext(SidebarBodiesContext);
  if (sidebar === undefined) return null;
  return (
    <div className="flex flex-col gap-2">
      {sidebar.list.plugins.map(({ plugin, title, workers }) => (
        <div key={plugin} data-plugin-teammates={plugin}>
          <h3 className="px-2 pb-0.5 text-xs text-text-3">{title}</h3>
          {sidebar.drawWorkstation(title, workers)}
        </div>
      ))}
    </div>
  );
}
