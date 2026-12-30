/** The board across the main content area (`workstation.pages`). The open question is in the address. */
import type { WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { Board } from "./board";

export default function MainPage({ item, openPage, openTeammate }: WorkstationPageProps) {
  return (
    <div className="eb-page">
      <Board open={item} onOpen={(id) => openPage("evidence-board", id)} openTeammate={openTeammate} />
    </div>
  );
}
