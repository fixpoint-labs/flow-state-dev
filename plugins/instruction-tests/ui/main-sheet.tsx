/** The plugin's screen as a sheet (`teammates.sheets`), where Teammates has no pages. What is open is lost when it closes. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Screen } from "./screen";
import { useStartAtTop } from "./shared/page";

export default function MainSheet({ item }: { item?: string }) {
  const top = useStartAtTop();
  const root = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => top(root.current), [top]);
  // Starts the sheet at its beginning, and lets go of it when it closes.
  useEffect(() => {
    toTop();
    return () => top(null);
  }, [top, toTop]);
  const [open, setOpen] = useState({ from: item, item });
  // Opened again from another reply while it is up.
  const shown = open.from === item ? open.item : item;
  return (
    <div ref={root} className="it-root">
      <Screen item={shown} onOpen={(next) => setOpen({ from: item, item: next })} toTop={toTop} />
    </div>
  );
}
