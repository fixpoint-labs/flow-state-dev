/** The board across the main content area (`workstation.pages`). The open question is in the address. */
import { Board } from "./board";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, openTeammate }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="eb-page">
      <Board open={item} onOpen={(id) => openPage("evidence-board", id)} openTeammate={openTeammate} />
    </div>
  );
}
