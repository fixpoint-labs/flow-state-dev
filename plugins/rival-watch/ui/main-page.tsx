/** The plugin's page in the main content area (`workstation.pages`). The open change is in the address. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { Screen } from "./screen";

export default function MainPage({ item, openPage, openTeammate }: WorkstationLinks & { item?: string }) {
  return <Screen openTeammate={openTeammate} page={{ item, open: (next) => openPage("rival-watch", next) }} />;
}
