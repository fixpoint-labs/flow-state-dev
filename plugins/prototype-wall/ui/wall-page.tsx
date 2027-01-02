/** The Prototype Wall as a page (`workstation.pages`). Its address names what is open: a screen, or the versions of one side by side. */
import { useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, KnownCode, OpenTeammate, useSampleWall, useStoredWall } from "./api";
import { headline, type Idea, PAGE, standing, together, versionsOf } from "./rules";
import { SAMPLE, SAMPLE_CODE } from "./sample";
import { Trials } from "./stage";
import { Large, useDrafts, Viewer } from "./viewer";
import { Notice } from "./wall";
import { First, NewIdea, OneWall } from "./walls";

interface Props {
  item?: string;
  openPage: (key: string, item?: string) => void;
  openTeammate: (worker: string) => void;
}

export default function WallPage({ item, openPage, openTeammate }: Props) {
  const stored = useStoredWall();
  const sample = useSampleWall(SAMPLE);
  const drafts = useDrafts();
  const root = useRef<HTMLDivElement>(null);
  const fresh = useRef<string>(undefined);
  const last = useRef(item);
  // A desktop screen is wider than what the page has left beside the sidebar.
  const [full, setFull] = useState(false);
  const go = (to?: string) => openPage(PAGE, to);
  // The page stays as it is scrolled and loses the focused button when another item opens in it.
  useEffect(() => {
    if (last.current === item) return;
    last.current = item;
    const seen = fresh.current === undefined ? null : root.current!.querySelector(`[data-version="${fresh.current}"]`);
    fresh.current = undefined;
    if (seen === null) root.current!.scrollIntoView?.({ block: "start" });
    else seen.scrollIntoView?.({ block: "center" });
    root.current!.focus({ preventScroll: true });
  }, [item]);

  const held: Held = item?.startsWith("sample") ? sample : stored;
  const open = item?.split(".") ?? [];
  const idea = held.wall.ideas.find((one) => one.id === (held.wall.versions.find((version) => version.id === open[0])?.idea ?? item));
  const large =
    idea === undefined || item === idea.id
      ? undefined
      : {
          held,
          open,
          drafts,
          onOpen: (ids: readonly string[]) => go(ids.length > 0 ? together(ids) : held.sample ? undefined : idea.id),
          onBuilt: (ids: readonly string[]) => {
            fresh.current = ids[0];
            setFull(false);
            go(idea.id);
          },
        };
  return (
    <OpenTeammate.Provider value={openTeammate}>
    <div ref={root} tabIndex={-1} className="pw-page">
      <Screen className="pw-root">
        <Trials held={stored} versions={stored.wall.versions} />
        {stored.failed === undefined ? null : <Problem onRetry={stored.refresh}>{stored.loaded ? "This may be out of date. Workstation isn’t answering." : "The wall didn’t load."}</Problem>}
        {!stored.loaded ? (
          stored.failed === undefined ? <Loading label="Loading the wall" /> : null
        ) : item === undefined ? (
          stored.wall.ideas.length === 0 ? (
            <First held={stored} onStarted={go} sample={<KnownCode.Provider value={SAMPLE_CODE}><OneWall held={sample} idea={SAMPLE.ideas[0]!} drafts={drafts} onShow={(ids) => go(together(ids))} /></KnownCode.Provider>} />
          ) : (
            <Home held={stored} onOpen={go} />
          )
        ) : idea === undefined && !stored.current ? (
          <Loading label="Loading the wall" />
        ) : idea === undefined ? (
          <Notice act={<Button onClick={() => go()}>All screens</Button>}>This isn’t on the wall any more.</Notice>
        ) : (
          <KnownCode.Provider value={held.sample ? SAMPLE_CODE : NONE}>
            <nav className="pw-crumbs" aria-label="Where you are">
              <Button look="quiet" onClick={() => go()}>
                All screens
              </Button>
              {large !== undefined && !held.sample ? (
                <Button look="quiet" onClick={() => go(idea.id)}>
                  {idea.text}
                </Button>
              ) : null}
            </nav>
            {large !== undefined ? (
              <>
                <Large {...large} idea={idea} onFull={() => setFull(true)} />
                {full ? <Viewer {...large} onOpen={(ids) => (ids.length > 0 ? large.onOpen(ids) : setFull(false))} /> : null}
              </>
            ) : (
              <>
                {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
                <OneWall key={idea.id} held={held} idea={idea} drafts={drafts} onShow={(ids) => go(together(ids))} />
              </>
            )}
          </KnownCode.Provider>
        )}
      </Screen>
    </div>
    </OpenTeammate.Provider>
  );
}
const NONE = {};

/** Every screen and where it stands, and the form for another. */
function Home({ held, onOpen }: { held: Held; onOpen: (idea: string) => void }) {
  return (
    <>
      <table className="pw-table">
        <thead>
          <tr>
            <th scope="col">Screen</th>
            <th scope="col">Made for</th>
            <th scope="col">Versions</th>
            <th scope="col">Where it stands</th>
          </tr>
        </thead>
        <tbody>
          {[...held.wall.ideas].reverse().map((idea) => (
            <Row key={idea.id} held={held} idea={idea} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
      <h2 className="pw-next-one">New screen</h2>
      <NewIdea held={held} onStarted={onOpen} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
    </>
  );
}

function Row({ held, idea, onOpen }: { held: Held; idea: Idea; onOpen: (idea: string) => void }) {
  const versions = standing(versionsOf(held.wall, idea.id));
  const undecided = !versions.some((one) => one.picked || one.state === "building" || one.state === "trying");
  return (
    <tr>
      <td>
        <button type="button" className="pw-link" onClick={() => onOpen(idea.id)}>
          {idea.text}
        </button>
      </td>
      <td>{idea.size === "desktop" ? "Desktop" : "Phone"}</td>
      <td>{versions.length}</td>
      <td>{undecided ? "Nothing chosen yet" : headline({ ...held.wall, versions })}</td>
    </tr>
  );
}
