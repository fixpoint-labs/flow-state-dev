/** The screen in the main content area (`teammates.pages`). The open change is in the address. */
import type { Links } from "./shared/page";
import { Screen } from "./screen";

export default function MainPage({ item, openPage, openTeammate }: Pick<Links, "openTeammate"> & { item?: string; openPage: (key: string, item?: string) => void }) {
  return <Screen openTeammate={openTeammate} page={{ item, open: (next) => openPage("rival-watch", next) }} />;
}
