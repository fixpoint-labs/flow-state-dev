/** The desk as a page in the main content area (`teammates.pages`). The open draft is in the page's address. */
import type { Links } from "./shared/page";
import type { MainScreenLinks } from "./shared/main-screen";
import { Desk } from "./desk";

export default function MainPage({ item, openPage, openTeammate }: { item?: string } & Required<Pick<MainScreenLinks, "openPage">> & Links) {
  return (
    <div className="fs-page">
      <Desk open={item} onOpen={(id) => openPage("fact-stamp", id)} openTeammate={openTeammate} />
    </div>
  );
}
