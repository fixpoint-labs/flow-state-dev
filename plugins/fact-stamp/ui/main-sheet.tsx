/** The desk as a sheet (`teammates.sheets`), for a Teammates without pages. It keeps the open draft itself. */
import { useEffect, useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Desk } from "./desk";

export default function MainSheet({ item, openTeammate }: { item?: string } & Links) {
  const [open, setOpen] = useState(item);
  useEffect(() => setOpen(item), [item]);
  const top = useStartAtTop();
  return (
    <div ref={top}>
      <Desk open={open} onOpen={setOpen} openTeammate={openTeammate} />
    </div>
  );
}
