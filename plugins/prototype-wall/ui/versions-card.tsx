/** The card a builder puts in the conversation when it opens a round: the versions, live as they land. */
import { useState } from "react";
import { useStoredWall, useTick } from "./api";
import { builderOf, isLate, PAGE, together } from "./rules";
import { Button, Loading, Problem } from "./shared/parts";
import { useDrafts, Viewer } from "./viewer";
import { Notice, Ticked, WallGrid } from "./wall";
import { Trials } from "./stage";
import "./prototype-wall.css";

interface Props {
  item: { value: { versions: string[] } };
  /** Only where Teammates lets a card open a page. Without it, versions open in a window over the conversation. */
  openPage?: (key: string, item?: string) => void;
}

export default function VersionsCard({ item, openPage }: Props) {
  const held = useStoredWall();
  const [open, setOpen] = useState<readonly string[]>([]);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const show = (ids: readonly string[]) => (openPage === undefined ? setOpen(ids) : openPage(PAGE, together(ids)));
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
            : later.state === "trying"
              ? `Version ${later.number} is being checked, on ${where}`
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
          <Trials held={held} versions={later === undefined ? versions : [...versions, later]} />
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
          {openPage === undefined ? (
            <p className="pw-quiet" role="status">
              {news}
            </p>
          ) : (
            <div>
              <Button onClick={() => openPage(PAGE, idea?.id)}>Open the Prototype Wall</Button>
            </div>
          )}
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
