/** The Prototype Wall as a sheet (`teammates.sheets`), for a Teammates without pages in its main area. `wall-page.tsx` is the page. */
import { useEffect, useRef, useState } from "react";
import { KnownCode, useKept, useSampleWall, useStoredWall } from "./api";
import { SAMPLE, SAMPLE_CODE } from "./sample";
import { useStartAtTop } from "./shared/page";
import { Button, Loading, Problem } from "./shared/parts";
import { Trials } from "./stage";
import { useDrafts, Viewer } from "./viewer";
import { First, NewIdea, OneWall, type OneWallProps } from "./walls";

export default function WallSheet() {
  const held = useStoredWall();
  const { ideas } = held.wall;
  const [chosen, setChosen] = useKept("prototype-wall.idea");
  const [adding, setAdding] = useState(false);
  const idea = ideas.find((one) => one.id === chosen) ?? ideas.at(-1);
  const started = (id: string) => {
    setChosen(id);
    setAdding(false);
  };
  return (
    <div className="pw-root" ref={useStartAtTop()}>
      <Trials held={held} versions={held.wall.versions} />
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn’t answering." : "The wall didn’t load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? <Loading label="Loading the wall" /> : null
      ) : idea === undefined ? (
        <First held={held} onStarted={started} sample={<Sample />} />
      ) : (
        <>
          {ideas.length === 1 && !adding ? null : (
            <nav className="pw-ideas" aria-label="Screens">
              {ideas.map((one) => (
                <Button key={one.id} aria-pressed={one.id === idea.id && !adding} onClick={() => started(one.id)} title={one.text}>
                  <span>{one.text}</span>
                </Button>
              ))}
              <Button look="quiet" aria-pressed={adding} onClick={() => setAdding(true)}>
                New screen
              </Button>
            </nav>
          )}
          {adding ? <NewIdea held={held} onStarted={started} focused /> : null}
          {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
          {adding ? null : <Wall key={idea.id} held={held} idea={idea} onNew={ideas.length > 1 ? undefined : () => setAdding(true)} />}
        </>
      )}
    </div>
  );
}

function Sample() {
  const held = useSampleWall(SAMPLE);
  return (
    <KnownCode.Provider value={SAMPLE_CODE}>
      <Wall held={held} idea={SAMPLE.ideas[0]!} />
    </KnownCode.Provider>
  );
}

/** A wall whose versions open over the whole window: the sheet is too small for them. */
function Wall(props: Omit<OneWallProps, "onShow" | "drafts">) {
  const { held } = props;
  const [open, setOpen] = useState<readonly string[]>([]);
  const drafts = useDrafts();
  const root = useRef<HTMLDivElement>(null);
  const [fresh, setFresh] = useState<string>();
  // The new version is where the eye goes next, once it is on the page.
  useEffect(() => {
    if (fresh === undefined) return;
    root.current?.querySelector(`[data-version="${fresh}"]`)?.scrollIntoView?.({ block: "center" });
    setFresh(undefined);
  }, [fresh]);
  return (
    <div ref={root}>
      <OneWall {...props} drafts={drafts} onShow={setOpen} />
      {open.length === 0 ? null : (
        <Viewer
          held={held}
          open={open}
          onOpen={setOpen}
          drafts={drafts}
          onBuilt={(ids) => {
            setOpen([]);
            setFresh(ids[0]);
          }}
        />
      )}
    </div>
  );
}
