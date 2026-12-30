/** War Room in the main area (`workstation.pages`). The room that is open is in the address. */
import type { Links } from "./shared/page";
import { WarRoom } from "./screen";

export default function MainPage({ item, openPage, openTask }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="wr-page">
      <WarRoom place={{ room: item, go: (room) => openPage("war-room", room) }} openTask={openTask} />
    </div>
  );
}
