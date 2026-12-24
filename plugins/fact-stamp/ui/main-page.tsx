/** The desk as a page in the main content area (`teammates.pages`). The open draft is in the page's address. */
import type { Links } from "./shared/page";
import { Desk } from "./desk";

export default function MainPage({ item, openPage, openTeammate }: { item?: string } & Pick<Links, "openPage" | "openTeammate">) {
  return (
    <div className="fs-page">
      <Desk open={item} onOpen={(id) => openPage("fact-stamp", id)} openTeammate={openTeammate} />
    </div>
  );
}
