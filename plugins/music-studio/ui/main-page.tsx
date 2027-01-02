/** Music Studio's page (`workstation.pages`). `item` says what is open: nothing for every song, `new`, or a song's id. */
import { Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { All, New } from "./all";
import { SongScreen } from "./song";
import "./music-studio.css";

export default function MainPage({ item, openPage }: WorkstationLinks & { item?: string }) {
  return (
    <div className="ms-page">
      <Screen accent="teal" className="ms-root">
        {item === undefined || item === "" ? <All openPage={openPage} /> : item === "new" ? <New openPage={openPage} /> : <SongScreen key={item} id={item} openPage={openPage} />}
      </Screen>
    </div>
  );
}
