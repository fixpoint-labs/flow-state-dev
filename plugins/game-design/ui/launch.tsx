/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { useEffect, useRef } from "react";
import { place, useGames } from "./api";
import { headline } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const spot = useRef<HTMLSpanElement>(null);
  // A game was open when the page was reloaded. Only the row's own button can open the sheet it was in.
  useEffect(() => {
    if (place.read("open") !== undefined) spot.current?.closest("button")?.click();
  }, []);
  return (
    <span ref={spot} style={{ display: "contents" }}>
      <Launch name="Game Design" line={headline(useGames().value?.games ?? [])} />
    </span>
  );
}
