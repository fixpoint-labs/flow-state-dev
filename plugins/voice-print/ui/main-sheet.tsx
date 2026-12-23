/** Voice Print in a sheet (`teammates.sheets`), where Teammates has no pages. `item` is a draft to open. */
import { useEffect, useState } from "react";
import { VoicePrint } from "./voice-print";

export default function MainSheet({ item }: { item?: string }) {
  const [at, setAt] = useState(item);
  // The sheet stays mounted when a reply button opens it on another draft.
  useEffect(() => {
    if (item !== undefined) setAt(item);
  }, [item]);
  return <VoicePrint at={at} go={setAt} />;
}
