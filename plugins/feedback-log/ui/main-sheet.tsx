/** The log in a sheet (`teammates.sheets`), for a Teammates without pages. */
import { useEffect, useState } from "react";
import { FeedbackLog } from "./log";
import { useStartAtTop } from "./shared/page";

/** `item`: what to open at. */
export default function MainSheet({ item }: { item?: string }) {
  const [open, setOpen] = useState(item);
  // A link opens the sheet that is open already at something else.
  useEffect(() => setOpen(item), [item]);
  const top = useStartAtTop();
  return (
    <div ref={top}>
      <FeedbackLog item={open} onOpen={setOpen} />
    </div>
  );
}
