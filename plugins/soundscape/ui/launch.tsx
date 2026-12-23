/** The sidebar row that opens the sheet (`teammates.sectionItems`). It also keeps the player fed while the sheet is closed. */
import { Launch } from "./shared/parts";
import { Feed, usePlayer } from "./feed";
import type { Heard } from "./player";
import { inWords } from "./work";

function line({ playing, elsewhere, muted, sample, lost, work }: Heard): string {
  if (!playing) return elsewhere ? "Listening in another window" : "Off";
  if (sample !== undefined) return "Playing the sample";
  if (lost) return "Waiting for Teammates";
  if (work === undefined) return "Starting";
  return `${muted ? "Muted" : "Listening"} · ${inWords(work.voices).toLowerCase()}`;
}

export default function LaunchEntry() {
  return (
    <>
      <Launch name="Soundscape" line={line(usePlayer())} />
      <Feed />
    </>
  );
}
