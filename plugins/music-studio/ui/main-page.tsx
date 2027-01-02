/** Music Studio's page (`workstation.pages`). `item` says what is open: nothing for every song, `new` for the same with the keyboard in the box, or a song's id. */
import { useCallback } from "react";
import { Screen, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { ListView } from "./list-view";
import { SongScreen } from "./song";
import "./music-studio.css";

/** What is opened starts at its beginning, wherever the list was scrolled to. */
const toTop = (node: HTMLElement | null) => {
  for (let up = node?.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
};

export default function MainPage({ item = "", openPage }: WorkstationPageProps) {
  const top = useCallback(toTop, []);
  return (
    <div className="ms-page">
      <Screen accent="teal" className="ms-root" ref={top} key={item}>
        {item === "" || item === "new" ? <ListView asking={item === "new"} openPage={openPage} /> : <SongScreen id={item} openPage={openPage} />}
      </Screen>
    </div>
  );
}
