/**
 * Runbooks, on whichever screen Workstation gives it: what waits for the user, the runs under way and
 * the runbooks, and the way into each. `item` says what is open: nothing for the start, `notes`,
 * `sample`, `new`, `book.<id>`, `edit.<id>` or `run.<id>`. The page keeps it in the address.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading, Problem, SampleNote, Screen, Split, SplitToggle, useSplit, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { type Hand, type Held, type Shelf, useHands, useNow, useRunOf, useSampleRun, useShelf, useYours } from "./api";
import { Book, Pressing, reached } from "./book";
import { blankWriting, dropWriting, Editor, keptWriting, writingOf } from "./editor";
import { useDrafting } from "./drafting";
import { Notes } from "./notes";
import { type Run, type Runbook, currentOf, dayOf, tookAll } from "./rules";
import { type RunLinks, RunScreen } from "./run";
import { RunChat } from "./run-chat";
import { sampleOf } from "./sample";
import { count, day, long, sorted, standing } from "./words";
import "./runbooks.css";

export type Open = (item?: string) => void;

export function Runbooks({ item = "", onOpen, links }: { item?: string; onOpen: Open; links: RunLinks }) {
  const { value, failed, answered, refresh } = useShelf();
  const hands = useHands() ?? [];
  const now = useNow();
  const [saved, setSaved] = useState<Runbook>();
  const split = useSplit("runbooks");
  const title = useRef<HTMLHeadingElement>(null);
  const shown = useRef(item);
  const root = useRef<HTMLDivElement>(null);
  // Another screen starts at its top. The keyboard goes to its title when the button that opened it is gone.
  useEffect(() => {
    if (shown.current === item) return;
    shown.current = item;
    refresh();
    title.current?.scrollIntoView({ block: "center" });
    // Workstation puts the keyboard on the whole page when its item changes. What there is to do is one step further in.
    const timer = setTimeout(() => {
      const on = document.activeElement;
      if (on === document.body || (on !== root.current && on?.contains(root.current))) (root.current?.querySelector<HTMLElement>("[data-first]") ?? title.current)?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(timer);
  }, [item, refresh]);

  /** `run`: the run on screen, which has its conversation beside it. */
  const screen = (children: ReactNode, run?: string) => {
    const all = (
      <>
        {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your runbooks didn’t load." : "Workstation isn’t answering, so this may be out of date."}</Problem>}
        {children}
      </>
    );
    return (
      <Screen accent="teal" className="rb-root" ref={root}>
        {run === undefined ? all : (
          <Split split={split} label="Conversation" title={<strong>Runbook Clerk</strong>} back="Steps" side={<RunChat key={run} run={run} />}>
            {all}
          </Split>
        )}
      </Screen>
    );
  };
  const page = (name: string, back: string | undefined, backTo: string, children: ReactNode, run?: string) =>
    screen(
      <>
        <header className="rb-head">
          <div className="rb-head-line">
            <Button look="quiet" onClick={() => onOpen(back)}>
              ‹ {backTo}
            </Button>
            {run === undefined ? null : <SplitToggle split={split}>Runbook Clerk</SplitToggle>}
          </div>
          <h2 ref={title} tabIndex={-1}>
            {name}
          </h2>
        </header>
        {children}
      </>,
      run,
    );

  if (value === undefined) return screen(failed === undefined ? <Loading /> : null);
  const [on = "", id = ""] = item.split(".", 2);
  const done = (runbook: Runbook) => {
    setSaved(runbook);
    onOpen(`book.${runbook.id}`);
  };
  const gone = (what: string) => page("Runbooks", undefined, "Runbooks", <p className="rb-aside">This {what} is no longer kept.</p>);

  if (on === "sample") return screen(<Sample onClose={() => onOpen()} />);
  if (on === "notes") return page("Start from notes", undefined, "Runbooks", <Notes replaces={keptWriting("new")?.name} onReady={() => onOpen("new")} onBlank={() => onOpen("new")} />);
  if (on === "new") return page("New runbook", undefined, "Runbooks", <Write key="new" of={undefined} hands={hands} runs={[]} onSaved={done} onCancel={() => onOpen()} />);
  if (on === "run") {
    const run = value.runs.find((one) => one.id === id);
    const book = run === undefined ? undefined : value.runbooks.find((one) => one.id === run.runbook);
    return page(run === undefined ? "Run" : `${run.runbookName} ${run.name}`, book === undefined ? undefined : `book.${book.id}`, book?.name ?? "Runbooks", <StoredRun key={id} id={id} runs={value.runs} links={links} />, run?.id);
  }
  if (on === "book" || on === "edit" || on === "start") {
    const read = value.runbooks.find((one) => one.id === id);
    // Just saved here, and maybe not read back yet.
    const book = saved?.id === id && saved.version > (read?.version ?? 0) ? saved : read;
    // Until the first read since this screen opened, the runbook may be newer than what is shown, or missing from it.
    if (!answered && (book === undefined || on === "edit")) return screen(<Loading />);
    if (book === undefined) return gone("runbook");
    const runs = value.runs.filter((run) => run.runbook === id);
    if (on === "edit") return page("Edit the runbook", `book.${id}`, book.name, <Write key={id} of={book} hands={hands} runs={runs} onSaved={done} onCancel={() => onOpen(`book.${id}`)} />);
    return page(book.name, undefined, "Runbooks", <Book key={item} starting={on === "start"} runbook={book} runs={runs} now={now} unsaved={keptWriting(id) !== undefined} onEdit={() => onOpen(`edit.${id}`)} onReworked={() => onOpen(`edit.${id}`)} onRun={(run) => onOpen(`run.${run}`)} onRemoved={() => (setSaved(undefined), onOpen())} />);
  }

  const unsaved = <Unsaved onOpen={onOpen} />;
  if (value.runbooks.length === 0 && value.runs.length === 0) {
    return screen(
      <>
        {unsaved}
        <Welcome
          icon={<PluginIcon size={64} />}
          title="Write it once, and your team runs it"
          actions={
            <>
              <Button look="primary" onClick={() => onOpen("notes")}>
                Start from notes
              </Button>
              <Button onClick={() => onOpen("new")}>Write the steps</Button>
              <Button look="quiet" onClick={() => onOpen("sample")}>
                Show me a sample
              </Button>
            </>
          }
        >
          A code review, a release, month end. You say what this one is about, and your teammates do the steps, in order. Each result is checked, and it stops only where it needs you.
        </Welcome>
      </>,
    );
  }
  return screen(
    <>
      {unsaved}
      <Shelves shelf={value} now={now} onOpen={onOpen} />
      <div className="rb-actions">
        <Button onClick={() => onOpen("new")}>New runbook</Button>
        <Button look="quiet" onClick={() => onOpen("notes")}>
          Start from notes
        </Button>
      </div>
    </>,
  );
}

/** A new runbook that isn't saved: still being drafted, or kept from before. Opening it is the user's to press. */
function Unsaved({ onOpen }: { onOpen: Open }) {
  const [, again] = useState(0);
  const { busy, problem } = useDrafting("new", () => {});
  const kept = keptWriting("new");
  if (busy) return <p className="wsp-note" role="status"><span>Drafting the steps from your notes.</span></p>;
  return (
    <>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {kept === undefined ? null : (
        <div className="wsp-note" role="status">
          <span>{kept.name.trim() === "" ? "Your new runbook" : `“${kept.name.trim()}”`} isn’t saved yet.</span>
          <Button onClick={() => onOpen("new")}>Go on</Button>
          <Button look="quiet" onClick={() => (dropWriting("new"), again((n) => n + 1))}>
            Discard
          </Button>
        </div>
      )}
    </>
  );
}

/** The editor on what this browser kept of it, else on the runbook as it is now, else on a blank one. */
function Write({ of, ...rest }: { of: Runbook | undefined; hands: readonly Hand[]; runs: readonly Run[]; onSaved: (runbook: Runbook) => void; onCancel: () => void }) {
  const [first] = useState(() => {
    const kept = keptWriting(of?.id ?? "new");
    if (of === undefined) return kept ?? blankWriting();
    return kept ?? writingOf(of);
  });
  return (
    <>
      {of !== undefined && first.seen !== of.version ? <Problem>This runbook was changed in another window after you began, so this can’t be saved. Copy what you need, discard it, then edit again.</Problem> : null}
      <Editor first={first} {...rest} />
    </>
  );
}

function StoredRun({ id, runs, links }: { id: string; runs: readonly Run[]; links: RunLinks }) {
  const { held, failed, refresh } = useRunOf(id);
  if (held === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This run didn’t load.</Problem>;
  if (held === null) return <p className="rb-aside">This run is no longer kept.</p>;
  return <RunScreen held={held} last={before(runs, held.run)} others={runs.filter((run) => run.runbook === held.run.runbook && run.id !== id)} links={links} />;
}
const before = (runs: readonly Run[], run: Run): Run | undefined => runs.filter((one) => one.runbook === run.runbook && one.id !== run.id && one.startedAt < run.startedAt && one.ended?.how === "done").sort((a, b) => b.startedAt - a.startedAt)[0];

/** Runs with a step that is late or due today, then those that wait for the user, then the others under way, then every runbook. */
function Shelves({ shelf, now, onOpen }: { shelf: Shelf; now: number; onOpen: Open }) {
  const isYours = useYours(shelf, now);
  const { due, yours, others } = sorted(shelf.runs, isYours, dayOf(now));
  const list = (name: string, runs: readonly Run[]) =>
    runs.length === 0 ? null : (
      <section className="rb-section">
        <h3>{name}</h3>
        <ul className="rb-list">
          {runs.map((run) => (
            <li key={run.id} data-yours={isYours(run) || undefined}>
              <button type="button" className="rb-open" onClick={() => onOpen(`run.${run.id}`)}>
                <strong>
                  {run.runbookName} <span>{run.name}</span>
                </strong>
                <small>
                  {standing(run, now)}: {run.steps[reached(run)]?.title}. Open for {long(now - run.entries[currentOf(run)]!.openedAt!)}.
                </small>
                <Pressing run={run} now={now} />
                <Progress run={run} />
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <>
      {list("Late or due today", due)}
      {list("Waiting for you", yours)}
      {list("Under way", others)}
      <section className="rb-section">
        <h3>Runbooks</h3>
        <div className="rb-scroll">
          <table className="rb-table rb-books">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Steps</th>
                <th scope="col">Last finished</th>
                <th scope="col">It took</th>
                <th scope="col">
                  <span className="wsp-hidden">Start</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shelf.runbooks.map((book) => {
                const last = shelf.runs.filter((run) => run.runbook === book.id && run.ended?.how === "done").sort((a, b) => b.ended!.at - a.ended!.at)[0];
                return (
                  <tr key={book.id}>
                    <th scope="row">
                      <button type="button" className="rb-link" onClick={() => onOpen(`book.${book.id}`)}>
                        {book.name}
                      </button>
                      {book.about === "" ? null : <small>{book.about}</small>}
                    </th>
                    <td>{book.steps.length}</td>
                    <td>{last === undefined ? <span className="rb-none">never</span> : day(last.ended!.at)}</td>
                    <td>{last === undefined ? "" : long(tookAll(last, now).all)}</td>
                    <td>
                      <Button aria-label={`Start a run of ${book.name}`} onClick={() => onOpen(`start.${book.id}`)}>
                        Start
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Progress({ run }: { run: Run }) {
  const done = reached(run);
  return (
    <span className="rb-progress" role="img" aria-label={`${done} of ${count(run.steps.length, "step")} done`}>
      {run.steps.map((step, i) => (
        <i key={step.id} data-done={i < done || undefined} data-here={i === done || undefined} />
      ))}
    </span>
  );
}

/** The sample: a reviewed pull request that waits for the user's decision, and the two before it. */
function Sample({ onClose }: { onClose: () => void }) {
  const [made] = useState(() => sampleOf(Date.now()));
  const held: Held = useSampleRun(made.runs[0]!);
  const now = useNow();
  const [place, setPlace] = useState<"run" | "book" | string>("run");
  const runs = useMemo(() => [held.run, ...made.runs.slice(1)], [held.run, made]);
  const past = made.runs.find((run) => run.id === place);
  return (
    <>
      <SampleNote onRemove={onClose}>None of this is real, and nothing you press here is stored.</SampleNote>
      <header className="rb-head">
        <h2>{place === "book" ? made.runbook.name : `${made.runbook.name} ${past?.name ?? held.run.name}`}</h2>
        <Button look="quiet" onClick={() => setPlace(place === "book" ? "run" : "book")}>
          {place === "book" ? "See the run" : "See the runbook and past runs"}
        </Button>
      </header>
      {place === "book" ? (
        <Book sample unsaved={false} runbook={made.runbook} runs={runs} now={now} onEdit={() => {}} onReworked={() => {}} onRemoved={() => {}} onRun={(id) => setPlace(id === held.run.id ? "run" : id)} />
      ) : past !== undefined && past.id !== held.run.id ? (
        <RunScreen key={past.id} held={{ run: past, busy: false, problem: undefined, fixed: true, act: async () => false }} last={undefined} others={[]} links={{}} />
      ) : (
        <RunScreen held={held} last={before(runs, held.run)} others={made.runs.slice(1)} links={{}} />
      )}
    </>
  );
}
