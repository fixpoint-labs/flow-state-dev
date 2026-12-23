/** Artifacts in a sheet, where Teammates has no pages (`teammates.sheets`). */
import { useState } from "react";
import { Artifacts } from "./main";
import { useStartAtTop, type Links } from "./shared/page";

export default function MainSheet({ item, ...links }: Links & { item?: string }) {
  const [open, setOpen] = useState(item);
  const top = useStartAtTop();
  return (
    // One element for each thing opened, so each starts at its top.
    <div key={open ?? ""} ref={top}>
      <Artifacts {...links} open={open} onOpen={setOpen} />
    </div>
  );
}
