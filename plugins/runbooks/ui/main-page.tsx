/** Runbooks across the main area (`workstation.pages`). What is open is in the address. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { Runbooks } from "./runbooks";

export default function MainPage({ item, openPage, openTeammate }: { item?: string } & WorkstationLinks) {
  return (
    <div className="rb-page">
      <Runbooks item={item} onOpen={(next) => openPage("runbooks", next)} links={{ openTeammate }} />
    </div>
  );
}
