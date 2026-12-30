/** The plugin's page in the main content area (`workstation.pages`). The open change is in the address. */
import type { Links } from "./shared/page";
import { Screen } from "./screen";

export default function MainPage({ item, openPage, openTeammate }: Links & { item?: string }) {
  return <Screen openTeammate={openTeammate} page={{ item, open: (next) => openPage("rival-watch", next) }} />;
}
