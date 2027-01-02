/** The card a builder puts in the conversation when it opens a round: the versions, live as they land. */
import { useState } from "react";
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useStoredWall } from "./api";
import { PAGE, together } from "./rules";
import { useDrafts } from "./viewer";
import { Notice, Ticked, WallGrid } from "./wall";
import { Trials } from "./stage";
import "./prototype-wall.css";

interface Props {
  item: { value: { versions: string[] } };
  openPage: (key: string, item?: string) => void;
}

export default function VersionsCard({ item, openPage }: Props) {
  const held = useStoredWall();
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const show = (ids: readonly string[]) => openPage(PAGE, together(ids));
  const drafts = useDrafts();
  // Drawn without the versions they came from, which hang on the wall itself.
  const versions = held.wall.versions.filter((one) => item.value.versions.includes(one.id) && !one.down);
  const idea = held.wall.ideas.find((one) => one.id === versions[0]?.idea);
  const now = ticked.filter((id) => versions.some((one) => one.id === id && one.state === "ready"));
  return (
    <Screen role="region" className="pw-root pw-chat" aria-label="Prototypes">
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the prototypes" /> : <Problem onRetry={held.refresh}>The prototypes didn’t load.</Problem>
      ) : versions.length === 0 && !held.current ? (
        <Loading label="Loading the prototypes" />
      ) : versions.length === 0 ? (
        <Notice>These versions were taken off the Prototype Wall.</Notice>
      ) : (
        <>
          <Trials held={held} versions={versions} />
          <h3 className="pw-chat-title">{idea?.text}</h3>
          <WallGrid
            held={held}
            idea={idea!}
            versions={versions}
            ticked={now}
            onTick={(id) => setTicked(now.includes(id) ? now.filter((one) => one !== id) : [...now, id])}
            onOpen={(id, ask) => {
              if (ask !== undefined) drafts.set([id], ask);
              show([id]);
            }}
          />
          <Ticked ids={now} onCompare={() => show(now)} onClear={() => setTicked([])} />
          <div>
            <Button onClick={() => openPage(PAGE, idea?.id)}>Open the Prototype Wall</Button>
          </div>
        </>
      )}
    </Screen>
  );
}
