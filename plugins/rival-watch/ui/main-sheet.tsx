/** The plugin's screen (`teammates.sheets`): the log of changes, and the pages being checked. */
import { useEffect } from "react";
import { isChecking } from "./rules";
import { focusOn, type Held, useKept, useSampleWatch, useStoredWatch, useWriter } from "./api";
import { Changes } from "./changes";
import { AddPage, Pages, useTyped } from "./pages";
import { SAMPLE_DRAFT, sampleWatch } from "./sample";
import { Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import { type Links, useStartAtTop } from "./shared/page";
import { inLine, stampOf } from "./times";
import "./rival-watch.css";

function Sample({ onRemove }: { onRemove: () => void }) {
  const held = useSampleWatch(sampleWatch, SAMPLE_DRAFT);
  const writer = useWriter() ?? { id: "sample", name: "Writer" };
  return (
    <div className="rw-sample">
      <SampleNote onRemove={onRemove}>Three made-up competitors over six months. Nothing here is sent.</SampleNote>
      <Changes held={held} writer={writer} sample />
    </div>
  );
}

const PROMISE = "Add a competitor's pricing or product page. It is read every morning, and each change is logged here with the text before and after.";

function Status({ held }: { held: Held }) {
  const { watch } = held;
  const running = held.busy === "check" || isChecking(watch, Date.now());
  const last = Math.max(0, ...watch.pages.map((page) => page.triedAt));
  const troubled = watch.pages.filter((page) => page.trouble !== null).length;
  return (
    <header className="rw-status">
      <p>
        <span role="status">{running ? `Reading ${watch.pages.length === 1 ? "the page" : `${watch.pages.length} pages`}…` : held.said !== "" ? held.said : last === 0 ? "No pages yet" : `Last checked ${inLine(stampOf(last))}`}</span>
        <small>
          {troubled > 0 && !running ? <button type="button" className="rw-link" onClick={() => focusOn("#rw-pages")}>{troubled === 1 ? "1 page needs a look" : `${troubled} pages need a look`}</button> : watch.paused ? "The daily check is off" : "Checked every morning"}
        </small>
      </p>
      {watch.pages.length === 0 ? null : (
        <Button aria-disabled={running} onClick={() => (running ? undefined : void held.check())}>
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
  const writer = useWriter();
  const start = useStartAtTop();
  // The sheet opens over the page with the keyboard still behind it.
  useEffect(() => {
    if (document.activeElement?.closest(".rw-root") == null) document.querySelector<HTMLElement>(".rw-root")?.focus({ preventScroll: true });
  }, []);
  const trouble = (
    <>
      {rest.problem === undefined ? null : <Problem>{rest.problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{watch === undefined ? "The log didn't load." : "This may be out of date."}</Problem>}
    </>
  );
  if (watch === undefined)
    return (
      <div className="rw-root" ref={start} tabIndex={-1}>
        {trouble}
        {failed === undefined ? <Loading /> : null}
      </div>
    );
  const held: Held = { ...rest, watch };
  if (watch.pages.length === 0 && watch.changes.length === 0)
    return (
      <div className="rw-root" ref={start} tabIndex={-1}>
        {sampleGone === undefined ? (
          <>
            <header className="rw-hello">
              <h2>Track changes on competitors' pages</h2>
              <p>{PROMISE}</p>
            </header>
            {trouble}
            <AddPage held={held} typed={typed} first />
            <Sample onRemove={() => (setSampleGone("yes"), focusOn(".rw-add input"))} />
          </>
        ) : (
          <>
            {trouble}
            <Welcome
              title="Track changes on competitors' pages"
              body={<AddPage held={held} typed={typed} first />}
              actions={
                <Button look="quiet" onClick={() => (setSampleGone(undefined), focusOn(".rw-entry button"))}>
                  Show a sample
                </Button>
              }
            >
              {PROMISE}
            </Welcome>
          </>
        )}
      </div>
    );
  return (
    <div className="rw-root" ref={start} tabIndex={-1}>
      <Status held={held} />
      {trouble}
      <Changes held={held} writer={writer} sample={false} openTeammate={openTeammate} />
      <Pages held={held} typed={typed} />
    </div>
  );
}
