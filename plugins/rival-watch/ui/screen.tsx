/** The plugin's screen: the log of changes, and the pages being checked. The page and the sheet both draw this. */
import type { Ref } from "react";
import { isChecking, type Watch } from "./rules";
import { focusOn, type Held, useKept, useSampleWatch, useStoredWatch, useWriter } from "./api";
import { Changes } from "./changes";
import { AddPage, Pages, useTyped } from "./pages";
import { SAMPLE_DRAFT, sampleWatch } from "./sample";
import { Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import type { Links } from "./shared/page";
import { inLine, stampOf } from "./times";
import "./rival-watch.css";

function Sample({ onRemove, page }: { onRemove: () => void; page: MainPage | undefined }) {
  const held = useSampleWatch(sampleWatch, SAMPLE_DRAFT);
  const writer = useWriter() ?? { id: "sample", name: "Writer" };
  return (
    <div className="rw-sample">
      <SampleNote onRemove={onRemove}>Three made-up competitors over six months. Nothing here is sent.</SampleNote>
      <Changes held={held} writer={writer} sample page={page} />
    </div>
  );
}

/** The screen as a page: which item its address names, and a way to another. A sheet has neither. */
export interface MainPage {
  readonly item: string | undefined;
  readonly open: (item?: string) => void;
}
/** The item of the page that lists the watched pages; every other item is a change's id. */
const PAGES = "pages";
const hasLog = (watch: Watch) => watch.changes.length + watch.small.length > 0;

const PROMISE = "Add a competitor's pricing or product page. It is read every morning, and each change is logged here with the text before and after.";

function Status({ held, page, tab }: { held: Held; page: MainPage | undefined; tab: "changes" | "pages" }) {
  const { watch } = held;
  const running = held.busy === "check" || isChecking(watch, Date.now());
  const last = Math.max(0, ...watch.pages.map((page) => page.triedAt));
  const troubled = watch.pages.filter((page) => page.trouble !== null).length;
  return (
    <header className="rw-status">
      {page === undefined || !hasLog(watch) ? null : (
        <nav aria-label="Rival Watch">
          <button type="button" aria-current={tab === "changes" ? "page" : undefined} onClick={() => page.open()}>
            Changes
          </button>
          <button type="button" aria-current={tab === "pages" ? "page" : undefined} onClick={() => page.open(PAGES)}>
            Pages <span>{watch.pages.length}</span>
          </button>
        </nav>
      )}
      <p>
        <span role="status">{running ? `Reading ${watch.pages.length === 1 ? "the page" : `${watch.pages.length} pages`}…` : held.said !== "" ? held.said : last === 0 ? "No pages yet" : `Last checked ${inLine(stampOf(last))}`}</span>
        <small>
          {troubled > 0 && !running ? <button type="button" className="rw-link" onClick={() => (page?.open(PAGES), focusOn("#rw-pages"))}>{troubled === 1 ? "1 page needs a look" : `${troubled} pages need a look`}</button> : watch.paused ? "The daily check is off" : "Checked every morning"}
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

export function Screen({ openTeammate, page, root }: Pick<Links, "openTeammate"> & { page?: MainPage; root?: Ref<HTMLDivElement> }) {
  const { watch, failed, refresh, ...rest } = useStoredWatch();
  const [sampleGone, setSampleGone] = useKept("rival-watch.sample-removed");
  const typed = useTyped();
  const writer = useWriter();
  const look = page === undefined ? "rw-root" : "rw-root rw-full";
  const trouble = (
    <>
      {rest.problem === undefined ? null : <Problem>{rest.problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{watch === undefined ? "The log didn't load." : "This may be out of date."}</Problem>}
    </>
  );
  if (watch === undefined)
    return (
      <div className={look} ref={root} tabIndex={-1}>
        {trouble}
        {failed === undefined ? <Loading /> : null}
      </div>
    );
  const held: Held = { ...rest, watch };
  if (watch.pages.length === 0 && watch.changes.length === 0)
    return (
      <div className={look} ref={root} tabIndex={-1}>
        {sampleGone === undefined ? (
          <>
            <header className="rw-hello">
              <h2>Track changes on competitors' pages</h2>
              <p>{PROMISE}</p>
            </header>
            {trouble}
            <AddPage held={held} typed={typed} first />
            <Sample page={page} onRemove={() => (setSampleGone("yes"), focusOn(".rw-add input"))} />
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
  // Until something changed, what the pages say now is all there is to see.
  const tab = page !== undefined && (page.item === PAGES || !hasLog(watch)) ? "pages" : "changes";
  return (
    <div className={look} ref={root} tabIndex={-1}>
      <Status held={held} page={page} tab={tab} />
      {trouble}
      {tab === "changes" ? <Changes held={held} writer={writer} sample={false} openTeammate={openTeammate} page={page} /> : null}
      {tab === "pages" || page === undefined ? <Pages held={held} typed={typed} /> : null}
    </div>
  );
}
