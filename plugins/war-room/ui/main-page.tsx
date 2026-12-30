/** War Room in the main area (`workstation.pages`). The room that is open is in the address. */
import type { WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { WarRoom } from "./screen";

export default function MainPage({ item, openPage, openTask }: WorkstationPageProps) {
  return (
    <div className="wr-page">
      <WarRoom place={{ room: item, go: (room) => openPage("war-room", room) }} openTask={openTask} />
    </div>
  );
}
