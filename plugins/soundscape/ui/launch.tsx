/** The sidebar row: what it hears now, and a button that starts and stops it (`workstation.sectionItems`). It also keeps the player fed, as it is always on the page. */
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { Glyph, PAUSE, PLAY } from "./glyph";
import { Feed, usePlayer } from "./feed";
import { player, type Heard } from "./player";
import { PluginIcon } from "./icon";
import { inWords } from "./work";
import "./soundscape.css";

function line({ playing, elsewhere, muted, sample, lost, work }: Heard): string {
  if (!playing) return elsewhere ? "Listening in another window" : "Off";
  if (sample !== undefined) return "Playing the sample";
  if (lost) return "Waiting for Workstation";
  if (work === undefined) return "Starting";
  const now = work.voices.length === 0 ? undefined : inWords(work.voices);
  return muted ? ["Muted", now].filter(Boolean).join(" · ") : (now ?? "Listening");
}

export default function LaunchEntry() {
  const heard = usePlayer();
  const { playing, elsewhere, sample } = heard;
  const name = playing ? "Pause Soundscape" : elsewhere ? "Listen in this window" : "Listen to your team";
  return (
    <div className="ss-row">
      <span className="ss-launch">
        <PluginIcon size={34} style={{ marginLeft: 1 }} />
        <span className="ss-launch-words">
          <span className="ss-launch-name">Soundscape</span>
          <span className="ss-launch-line">{line(heard)}</span>
        </span>
      </span>
      <Button className="ss-toggle" look="quiet" aria-label={name} title={name} onClick={() => (!playing ? player().play() : sample === undefined ? player().pause() : player().endSample(false))}>
        <Glyph d={playing ? PAUSE : PLAY} />
      </Button>
      <Feed />
    </div>
  );
}
