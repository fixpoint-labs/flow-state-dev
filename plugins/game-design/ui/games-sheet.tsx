/** The games in a sheet, where Teammates has no pages. A game opens over the whole window, since a sheet is too narrow to design in. */
import { useState } from "react";
import { Games } from "./games";
import { useStartAtTop } from "./shared/page";
import { GameWindow } from "./workspace";
import "./game-design.css";

export default function GamesSheet() {
  const [open, setOpen] = useState<string>();
  return (
    <div className="gd-root" ref={useStartAtTop()}>
      <Games onOpen={setOpen} />
      {open === undefined ? null : <GameWindow key={open} id={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}
