/** The card a builder puts in the conversation when it opens a round: the versions, live as they land. */
import { useState } from "react";
import { useStoredWall, useTick } from "./api";
import { builderOf, isLate } from "./rules";
import { Loading, Problem } from "./shared/parts";
import { useDrafts, Viewer } from "./viewer";
import { Notice, Ticked, WallGrid } from "./wall";
import "./prototype-wall.css";

export default function VersionsCard({ item }: { item: { value: { versions: string[] } } }) {
  const held = useStoredWall();
  const [open, setOpen] = useState<readonly string[]>([]);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const drafts = useDrafts();
  const [built, setBuilt] = useState<string>();
  // Drawn without the versions they came from, which hang on the wall itself.
  const versions = held.wall.versions.filter((one) => item.value.versions.includes(one.id) && !one.down);
  const idea = held.wall.ideas.find((one) => one.id === versions[0]?.idea);
  const later = held.wall.versions.find((one) => one.id === built);
  const clock = useTick(held.clock, later?.state === "building");
  const where = "the Prototype Wall, in the sidebar.";
  const news =
    later === undefined
      ? `Also on ${where}`
      : later.state === "ready"
        ? `Version ${later.number} is ready on ${where}`
        : later.state === "failed"
          ? `${later.why} Try again on ${where}`
          : isLate(later, clock)
            ? `${builderOf(later.by).name} hasn’t come back with version ${later.number}. Try again on ${where}`
            : `Version ${later.number} is being built, on ${where}`;
  const now = ticked.filter((id) => versions.some((one) => one.id === id && one.state === "ready"));
  return (
    <section className="pw-root pw-chat" aria-label="Prototypes">
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the prototypes" /> : <Problem onRetry={held.refresh}>The prototypes didn’t load.</Problem>
      ) : versions.length === 0 ? (
        <Notice>These versions were taken off the Prototype Wall.</Notice>
      ) : (
        <>
          <h3 className="pw-chat-title">{idea?.text}</h3>
          <WallGrid
            held={held}
            idea={idea!}
            versions={versions}
            ticked={now}
            onTick={(id) => setTicked(now.includes(id) ? now.filter((one) => one !== id) : [...now, id])}
            onOpen={(id, ask) => {
              if (ask !== undefined) drafts.set([id], ask);
              setOpen([id]);
            }}
          />
          <Ticked ids={now} onCompare={() => setOpen(now)} onClear={() => setTicked([])} />
          <p className="pw-quiet" role="status">
            {news}
          </p>
          {open.length === 0 ? null : (
            <Viewer
              held={held}
              open={open}
              onOpen={setOpen}
              drafts={drafts}
              onBuilt={(ids) => {
                setOpen([]);
                setBuilt(ids[0]);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
