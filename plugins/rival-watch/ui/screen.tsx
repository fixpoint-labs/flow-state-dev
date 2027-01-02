/** The plugin's screen: the log of changes, and the pages being checked. */
import { Button, Loading, Problem, SampleNote, Screen as PluginScreen, Welcome, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { isChecking, type Watch } from "./rules";
import { focusOn, type Held, useKept, useSampleWatch, useStoredWatch, useWriter } from "./api";
import { Changes } from "./changes";
import { AddPage, Pages, useTyped } from "./pages";
import { SAMPLE_DRAFT, sampleWatch } from "./sample";
import { inLine, stampOf } from "./times";
import "./rival-watch.css";

function Sample({ onRemove, page, openTeammate }: { onRemove: () => void; page: MainPage } & Pick<WorkstationLinks, "openTeammate">) {
  const held = useSampleWatch(sampleWatch, SAMPLE_DRAFT);
  const writer = useWriter() ?? { id: "sample", name: "Writer" };
  return (
    <div className="rw-sample">
      <SampleNote onRemove={onRemove}>Three made-up competitors over six months. Nothing here is sent.</SampleNote>
      <Changes held={held} writer={writer} sample openTeammate={openTeammate} page={page} />
    </div>
  );
}

/** Which item the address names, and a way to another. */
export interface MainPage {
  readonly item: string | undefined;
  readonly open: (item?: string) => void;
}
/** The item of the page that lists the watched pages; every other item is a change's id. */
const PAGES = "pages";
const hasLog = (watch: Watch) => watch.changes.length + watch.small.length > 0;

const PROMISE = "Add a competitor's pricing or product page. It is read every morning, and each change is logged here with the text before and after.";

function Status({ held, page, tab }: { held: Held; page: MainPage; tab: "changes" | "pages" }) {
  const { watch } = held;
  const running = held.busy === "check" || isChecking(watch, Date.now());
  const last = Math.max(0, ...watch.pages.map((page) => page.triedAt));
  const troubled = watch.pages.filter((page) => page.trouble !== null).length;
  return (
    <header className="rw-status">
      {!hasLog(watch) ? null : (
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
          {troubled > 0 && !running ? <button type="button" className="rw-link" onClick={() => (page.open(PAGES), focusOn("#rw-pages"))}>{troubled === 1 ? "1 page needs a look" : `${troubled} pages need a look`}</button> : watch.paused ? "The daily check is off" : "Checked every morning"}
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

export function Screen({ openTeammate, page }: Pick<WorkstationLinks, "openTeammate"> & { page: MainPage }) {
  const { watch, failed, refresh, ...rest } = useStoredWatch();
  const [sampleGone, setSampleGone] = useKept("rival-watch.sample-removed");
  const typed = useTyped();
  const writer = useWriter();
  const trouble = (
    <>
      {rest.problem === undefined ? null : <Problem>{rest.problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{watch === undefined ? "The log didn't load." : "This may be out of date."}</Problem>}
    </>
  );
  if (watch === undefined)
    return (
      <PluginScreen accent="slate" className="rw-root">
        {trouble}
        {failed === undefined ? <Loading /> : null}
      </PluginScreen>
    );
  const held: Held = { ...rest, watch };
  if (watch.pages.length === 0 && watch.changes.length === 0)
    return (
      <PluginScreen accent="slate" className="rw-root">
        {sampleGone === undefined ? (
          <>
            <header className="rw-hello">
              <h2>Track changes on competitors' pages</h2>
              <p>{PROMISE}</p>
            </header>
            {trouble}
            <AddPage held={held} typed={typed} first />
            <Sample page={page} openTeammate={openTeammate} onRemove={() => (setSampleGone("yes"), focusOn(".rw-add input"))} />
          </>
        ) : (
          <>
            {trouble}
            <Welcome
              icon={<PluginIcon size={64} />}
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
      </PluginScreen>
    );
  // Until something changed, what the pages say now is all there is to see.
  const tab = page.item === PAGES || !hasLog(watch) ? "pages" : "changes";
  return (
    <PluginScreen accent="slate" className="rw-root">
      <Status held={held} page={page} tab={tab} />
      {trouble}
      {tab === "changes" ? <Changes held={held} writer={writer} sample={false} openTeammate={openTeammate} page={page} /> : <Pages held={held} typed={typed} />}
    </PluginScreen>
  );
}
