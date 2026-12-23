/** The board in a sheet (`teammates.sheets`), for a Teammates without pages. */
import { useState } from "react";
import { Board } from "./board";
import { type Links, useStartAtTop } from "./shared/page";

export default function MainSheet({ item, openTeammate }: Links & { item?: string }) {
  const [open, setOpen] = useState(item);
  return <Board open={open} onOpen={setOpen} top={useStartAtTop()} openTeammate={openTeammate} />;
}
