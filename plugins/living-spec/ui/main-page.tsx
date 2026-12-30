/** The Living Spec in the main content area (`workstation.pages`): the list, and beside it the open line and the work to do. `item` is the open line's id. */
import { useEffect, useRef, useState } from "react";
import { Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { SpecScreen } from "./spec";

/** From here on the list keeps readable lines with a column beside it. */
const WIDE = 900;

export default function MainPage({ item, openPage, openTeammate, openTask }: WorkstationLinks & { item?: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const node = root.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setWide(node.clientWidth >= WIDE));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return (
    <Screen accent="mint" className="ls-root ls-main" data-wide={wide || undefined} ref={root}>
      <SpecScreen aside={wide} opened={{ line: item, open: (line) => openPage("living-spec", line) }} openTeammate={openTeammate} openTask={openTask} />
    </Screen>
  );
}
