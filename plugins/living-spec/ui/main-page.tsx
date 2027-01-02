/** The Living Spec in the main content area (`workstation.pages`): the list and the work to do, with the conversation beside them. `item` is the open line's id. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { SpecScreen } from "./spec";

export default function MainPage({ item, openPage, openTeammate, openTask }: WorkstationLinks & { item?: string }) {
  return <SpecScreen opened={{ line: item, open: (line) => openPage("living-spec", line) }} openTeammate={openTeammate} openTask={openTask} />;
}
