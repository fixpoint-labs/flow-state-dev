/** Draft Review in a sheet (`teammates.sheets`), for a Teammates without pages. */
import { useState } from "react";
import type { Links } from "./api";
import { DraftReview } from "./reviews";
import { useStartAtTop } from "./shared/page";

export default function MainSheet({ item, ...links }: Links & { item?: string }) {
  const [open, setOpen] = useState(item);
  return (
    <div key={open ?? "list"} className="rv-root" ref={useStartAtTop()}>
      <DraftReview open={open} onOpen={setOpen} links={links} inSheet />
    </div>
  );
}
