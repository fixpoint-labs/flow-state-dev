/** Runbooks in a sheet (`teammates.sheets`), where Teammates has no pages. What is open is the sheet's own. */
import { useState } from "react";
import { Runbooks } from "./runbooks";
import { type Links, useStartAtTop } from "./shared/page";

export default function MainSheet({ item, ...links }: { item?: string } & Links) {
  const top = useStartAtTop();
  const [open, setOpen] = useState(item);
  return (
    <div>
      {/* Each screen starts at its top, not only the first. */}
      <span key={open} ref={top} />
      <Runbooks item={open} onOpen={setOpen} links={links} />
    </div>
  );
}
