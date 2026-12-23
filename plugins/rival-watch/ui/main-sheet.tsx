/** The plugin's screen (`teammates.sheets`): the newest news, the long view, and the pages being watched. */
import { useEffect, useRef, useState } from "react";
import { type Change, isChecking, isNews, type Watch } from "./rules";
import { type Held, useKept, useSampleWatch, useStoredWatch, useTeammates } from "./api";
import { History, Ignored } from "./history";
import { News } from "./news";
import { AddPage, Pages, useTyped } from "./pages";
import { SAMPLE_DRAFT, sampleWatch } from "./sample";
import { Announce, Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import { type Links, useStartAtTop } from "./shared/page";
import { PluginIcon } from "./shared/icon";
import { inLine, stampOf } from "./times";
import "./rival-watch.css";

/** The news on show and what came before it, over a stored watch or the sample. */
function Told({ held, sample, openTeammate }: { held: Held; sample: boolean } & Links) {
  const { watch, act } = held;
  const team = useTeammates();
  const [chosen, setChosen] = useState<string>();
  const top = useRef<HTMLDivElement>(null);
  const newest = watch.changes.find((one) => isNews(one) && !one.seen) ?? watch.changes.find(isNews);
  // The one first shown stays while it is read, also when something newer comes in.
  const [first, setFirst] = useState(newest?.id);
  const open: Change | undefined = watch.changes.find((one) => one.id === (chosen ?? first)) ?? newest;
  const fresh = watch.changes.filter((one) => isNews(one) && !one.seen && one.id !== open?.id);
  useEffect(() => {
    if (first === undefined && newest !== undefined) setFirst(newest.id);
  }, [first, newest]);
  // Seen once it was on screen for a moment, not by being drawn.
  const unseen = open !== undefined && !open.seen && open.reading !== null ? open.id : undefined;
  useEffect(() => {
    if (unseen === undefined) return;
    const timer = setTimeout(() => void act({ do: "seen", id: unseen }), 1_500);
    return () => clearTimeout(timer);
  }, [unseen, act]);
  const show = (id: string) => {
    setChosen(id);
    requestAnimationFrame(() => {
      top.current?.scrollIntoView?.({ block: "start" });
      top.current?.querySelector<HTMLElement>("#rw-headline")?.focus({ preventScroll: true });
    });
  };
  return (
    <div className="rw-told" ref={top}>
      {fresh.length > 0 ? (
        <Button className="rw-next" onClick={() => show(fresh[0]!.id)}>
          {fresh.length} more new
        </Button>
      ) : null}
      {open === undefined ? null : <News change={open} held={held} team={team.length === 0 && sample ? [{ id: "sample", name: "Writer" }] : team} sample={sample} openTeammate={openTeammate} />}
      <History watch={watch} open={open?.id} onOpen={show} />
      <Ignored watch={watch} onOpen={show} />
    </div>
  );
}

function Sample({ onRemove }: { onRemove: () => void }) {
  const held = useSampleWatch(sampleWatch, SAMPLE_DRAFT);
  return (
    <div className="rw-sample">
      <SampleNote onRemove={onRemove}>These three companies are made up, and nothing here is sent.</SampleNote>
      <Told held={held} sample />
    </div>
  );
}

/** Nothing has changed yet: what is being watched, in the pages' own words. */
function Quiet({ watch }: { watch: Watch }) {
  return (
    <section className="rw-calm">
      <h2>Nothing has changed yet</h2>
      <p>This is what {watch.pages.length === 1 ? "the page says" : "the pages say"} now. You'll see here when it isn't.</p>
      <ul>
        {watch.pages.map((page) => (
          <li key={page.id} className="rw-slip">
            <header>
              <strong>{page.rival}</strong>
              <span>{stampOf(page.readAt)}</span>
            </header>
            {page.facts.map((fact) => (
              <p key={fact} className="rw-line">
                {fact}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Status({ held }: { held: Held }) {
  const { watch } = held;
  const running = held.busy === "check" || isChecking(watch, Date.now());
  const last = Math.max(0, ...watch.pages.map((page) => page.triedAt));
  const troubled = watch.pages.filter((page) => page.trouble !== null).length;
  return (
    <header className="rw-status">
      <PluginIcon size={32} />
      <p>
        <span role="status">{running ? `Reading ${watch.pages.length === 1 ? "the page" : `${watch.pages.length} pages`}…` : held.said !== "" ? held.said : last === 0 ? "No pages yet" : `Last checked ${inLine(stampOf(last))}`}</span>
        <small>
          {troubled > 0 && !running ? <a href="#rw-pages">{troubled === 1 ? "1 page needs a look" : `${troubled} pages need a look`}</a> : watch.paused ? "The morning check is off" : "Checked every morning"}
        </small>
      </p>
      {watch.pages.length === 0 ? null : (
        <Button disabled={running} onClick={() => void held.check()}>
          Check now
        </Button>
      )}
    </header>
  );
}

export default function MainSheet({ openTeammate }: Links) {
  const { watch, failed, refresh, ...rest } = useStoredWatch();
  const [sampleGone, setSampleGone] = useKept("rival-watch.sample-removed");
  const typed = useTyped();
  const start = useStartAtTop();
  const trouble = (
    <>
      {rest.problem === undefined ? null : <Problem>{rest.problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{watch === undefined ? "Your watch didn't load." : "This may be out of date."}</Problem>}
    </>
  );
  if (watch === undefined)
    return (
      <div className="rw-root" ref={start}>
        {trouble}
        {failed === undefined ? <Loading /> : null}
      </div>
    );
  const held: Held = { ...rest, watch };
  if (watch.pages.length === 0 && watch.changes.length === 0)
    return (
      <div className="rw-root" ref={start}>
        {sampleGone === "" ? (
          <>
            <header className="rw-hello">
              <PluginIcon size={48} />
              <span>
                <h2>Know what your rivals changed</h2>
                <p>Their pages are read every morning. You see what is new, and what to do about it.</p>
              </span>
            </header>
            {trouble}
            <AddPage held={held} typed={typed} first />
            <Sample onRemove={() => setSampleGone("yes")} />
          </>
        ) : (
          <>
            {trouble}
            <Welcome
              title="Know what your rivals changed"
              body={<AddPage held={held} typed={typed} first />}
              actions={
                <Button look="quiet" onClick={() => setSampleGone("")}>
                  Show me a sample
                </Button>
              }
            >
              Their pages are read every morning. You see what is new, and what to do about it.
            </Welcome>
          </>
        )}
      </div>
    );
  return (
    <div className="rw-root" ref={start}>
      <Status held={held} />
      <Announce>{held.said}</Announce>
      {trouble}
      {watch.changes.some(isNews) ? <Told held={held} sample={false} openTeammate={openTeammate} /> : (
        <>
          <Quiet watch={watch} />
          <Ignored watch={watch} onOpen={() => undefined} />
        </>
      )}
      <Pages held={held} typed={typed} />
    </div>
  );
}
