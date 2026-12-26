/** The sheet, where Teammates has no pages: the user's tables. One opens over the whole window. */
import { useState } from "react";
import { useStartAtTop } from "./shared/page";
import { TableView } from "./table-view";
import { Tables } from "./tables";

export default function MainSheet() {
  const [open, setOpen] = useState<string>();
  return (
    <div className="dt-root" ref={useStartAtTop()}>
      <Tables onOpen={setOpen} />
      {open === undefined ? null : <TableView key={open} id={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}
