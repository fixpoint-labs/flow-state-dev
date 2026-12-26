/** The record across the main area (`teammates.pages`): the list, and beside it the request or release in the address. */
import { useLayoutEffect, useRef, useState } from "react";
import type { Links } from "./shared/page";
import { FocusGroup } from "./record";

/** From this width, in pixels, a list and what is open both have room. */
const WIDE = 820;

export default function MainPage({ item, openPage, openTeammate }: { item?: string; openPage: (key: string, item?: string) => void } & Links) {
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const node = root.current!;
    const measure = () => setWide(node.clientWidth >= WIDE);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(node);
    return () => seen.disconnect();
  }, []);
  return (
    <div className="fg-root fg-page" data-wide={wide || undefined} ref={root}>
      <FocusGroup at={item ?? "requests"} go={(to) => openPage("focus-group", to === "requests" ? undefined : to)} wide={wide} openTeammate={openTeammate} />
    </div>
  );
}
