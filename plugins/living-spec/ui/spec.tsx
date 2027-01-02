/** The Living Spec, how to begin and a sample, then the spec and the work it needs. */
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading, Problem, Screen, Split, type SplitState, SplitToggle, useSplit, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type Held, useKept, useSampleSpec, useStoredSpec } from "./api";
import { CheckerChat } from "./chat";
import { Details } from "./details";
import { Document, Editor, removeLine } from "./document";
import { headingText, isHeading, type Line, linesIn, LONGEST, MOST, numbers, type Offer, offers, type State, tally } from "./rules";
import { SAMPLE, TRY } from "./sample";
import { useWork, type Work, withIds } from "./work";
import { asMarkdown, counts, lines, linesNamed } from "./words";
import "./living-spec.css";

/** Which line is open, kept by the page's address. */
export interface Opened {
  readonly line: string | undefined;
  readonly open: (line?: string) => void;
}
type Links = Pick<WorkstationLinks, "openTeammate" | "openTask">;
/** `aside`: there is room for a column beside the list. */
type Room = { readonly aside?: boolean };
/** The conversation beside the spec, and whether it is on screen now. */
interface Talk {
  readonly split: SplitState;
  readonly shown: boolean;
}

/** From here on the list keeps readable lines with a column beside it, and {@link Split} shows both its sides. */
const WIDE = 900;
/** Whether the element that gets `ref` is that wide. */
function useWide() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => setWide(node.clientWidth >= WIDE));
    watch.observe(node);
    return () => watch.disconnect();
  }, []);
  return { ref, wide };
}

export function SpecScreen({ opened, openTeammate, openTask }: Links & { opened: Opened }) {
  const held = useStoredSpec();
  const work = useWork(held);
  const split = useSplit("living-spec");
  const whole = useWide();
  const main = useWide();
  const talk = { split, shown: whole.wide ? split.open : split.over };
  // Read in the conversation, so it isn't said again once that is closed.
  const { answer, dismiss } = work;
  useEffect(() => {
    if (talk.shown && answer?.said !== undefined) dismiss();
  }, [talk.shown, answer, dismiss]);
  return (
    <Screen accent="mint" className="ls-root" ref={whole.ref}>
      <Split split={split} label="Conversation" title={<strong>Spec Checker</strong>} back="Spec" side={<CheckerChat work={work} />}>
        <div className="ls-main" data-wide={main.wide || undefined} ref={main.ref}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Workstation isn’t answering." : "The spec didn’t load."}</Problem>}
      {!held.loaded ? held.failed === undefined ? <Loading label="Loading the spec" /> : null : held.spec.title === "" ? <Start held={held} work={work} talk={talk} /> : <Own held={held} work={work} talk={talk} aside={main.wide} opened={opened} openTeammate={openTeammate} openTask={openTask} />}
        </div>
      </Split>
    </Screen>
  );
}

const NOBODY: ReadonlySet<string> = new Set();
const needsWork = (state: State) => state !== "proven" && state !== "yours";

/** Before there is a spec: how to begin one, and a sample of what it becomes. */
function Start({ held, work, talk }: { held: Held; work: Work; talk: Talk }) {
  const sample = useSampleSpec(SAMPLE);
  const [hidden, setHidden] = useKept("living-spec.sample", "shown");
  const shown = hidden === "shown";
  const [told, setTold] = useState(false);
  // Also after Undo, so it can be shown again.
  const ready = sample.spec.lines.some((line) => line.id === TRY.line && line.text === TRY.from);
  const own = useRef<HTMLDivElement>(null);
  if (work.drafting) return <Drafting />;
  return (
    <div className="ls-start">
      <div className="ls-intro">
        <p>List what your project must do. Each requirement is checked against the project’s files, and you see when a later change breaks one.</p>
        <SplitToggle split={talk.split}>Spec Checker</SplitToggle>
      </div>
      <div ref={own}>
        <Write held={held} work={work}>
          {shown ? null : (
            <Button look="quiet" onClick={() => setHidden("shown")}>
              Show the sample
            </Button>
          )}
        </Write>
      </div>
      <Answer work={work} talk={talk} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {shown ? (
        <section className="ls-case ls-example" aria-label="Sample spec">
          <p className="ls-sample">
            <span>
              <strong>Sample.</strong> These files don’t exist. Edit a line to see what it affects.
            </span>
            {ready ? (
              <Button onClick={() => sample.edit([{ do: "reword", id: TRY.line, text: TRY.text, from: TRY.from }], { said: "You changed line 2.", from: TRY.line, edits: [{ do: "reword", id: TRY.line, text: TRY.from, from: TRY.text }] })}>Change line 2 to 50,000</Button>
            ) : null}
            <Button
              look="quiet"
              onClick={() => {
                setHidden("hidden");
                requestAnimationFrame(() => own.current?.querySelector("button")?.focus());
              }}
            >
              Remove sample
            </Button>
          </p>
          <Top held={sample} />
          <Document held={sample} sample checking={NOBODY} />
          {/* Nothing to do is offered before something changed: the way to begin is above. */}
          {ready && sample.undo === undefined ? null : <ToDo held={sample} work={{ ...work, coder: { ready: true, id: "", name: "Coder" }, busy: false, starting: false, start: () => setTold(true), check: () => setTold(true) }}>
            {told ? <p role="status">This is a sample, so nothing was started. In your own spec, your teammates get to work.</p> : null}
          </ToDo>}
        </section>
      ) : null}
    </div>
  );
}

/** While Spec Checker writes the first draft: the page it will fill. */
const Drafting = () => (
  <section className="ls-drafting" role="status">
    <h2>Spec Checker is reading your project.</h2>
    <p>The first draft appears here in a moment. Then each line is checked.</p>
    {[72, 88, 60].map((width) => (
      <div key={width} className="ls-line" data-state="open" data-busy aria-hidden="true">
        <i style={{ width: `${width}%` }} />
      </div>
    ))}
  </section>
);

/** The two ways to begin: a draft from the project, or your own list. */
function Write({ held, work, children }: { held: Held; work: Work; children: ReactNode }) {
  const [title, setTitle] = useKept("living-spec.draft-title", "");
  const [text, setText] = useKept("living-spec.draft", "");
  // A pasted document's first heading is its title.
  const { found, heading } = useMemo(() => {
    const all = linesIn(text);
    return title.trim() === "" && isHeading(all[0] ?? "") ? { found: all.slice(1), heading: headingText(all[0]!) } : { found: all, heading: undefined };
  }, [text, title]);
  const [writing, setWriting] = useState(text !== "" || title !== "");
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string>();
  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (starting) return;
    setStarting(true);
    const problem = await held.send([{ do: "start", title: heading ?? (title.trim() === "" ? "Our spec" : title), lines: withIds(found) }]);
    setStarting(false);
    setRefused(problem);
    if (problem !== undefined) return;
    // This form is gone by now, so the browser's copy goes by hand.
    for (const key of ["living-spec.draft-title", "living-spec.draft"]) localStorage.removeItem(key);
  };
  return (
    <form className="ls-write" onSubmit={(event) => void start(event)}>
      <div className="ls-acts">
        <Button look={writing ? undefined : "primary"} data-busy={work.busy || undefined} disabled={work.busy} onClick={work.draft}>
          {work.busy ? "Spec Checker is working" : "Draft it from this project"}
        </Button>
        {writing ? null : <Button onClick={() => setWriting(true)}>Write or paste a list</Button>}
        {children}
      </div>
      {!writing ? null : (
        <>
          <label htmlFor="ls-title">Name</label>
          <input id="ls-title" className="wsp-field" autoFocus placeholder="Exporting orders" value={title} maxLength={LONGEST.title} onChange={(event) => setTitle(event.target.value)} />
          <label htmlFor="ls-text">Requirements, one on each line</label>
          <textarea id="ls-text" className="wsp-field" rows={5} placeholder={"An export holds at most 10,000 rows.\nIt opens in Excel without a warning."} value={text} onChange={(event) => setText(event.target.value)} />
          <div className="ls-acts">
            <Button type="submit" look="primary" disabled={found.length === 0 || found.length > MOST.lines || starting}>
              {starting ? "Saving" : found.length === 0 ? "Create the spec" : `Create with ${lines(found.length)}`}
            </Button>
            {found.length > MOST.lines ? <small>A spec holds {MOST.lines} lines. This is {found.length}.</small> : null}
          </div>
        </>
      )}
      {refused === undefined ? null : <Problem>{refused}</Problem>}
    </form>
  );
}

function Own({ held, work, talk, aside, opened, openTeammate, openTask }: { held: Held; work: Work; talk: Talk; opened: Opened } & Room & Links) {
  const page = useRef<HTMLDivElement>(null);
  const [filtered, setFiltered] = useState(false);
  const waiting = [...held.verdicts.values()].filter((one) => needsWork(one.state)).length;
  const onCheck = work.busy ? undefined : (one: Line) => work.check([one]);
  /** The open line, where it has a column of its own. */
  const line = aside ? held.spec.lines.find((one) => one.id === opened.line) : undefined;
  const verdict = line === undefined ? undefined : held.verdicts.get(line.id);
  /** Send a coder for one line, where the project may have to change for it. */
  const startOf = (one: Line) => {
    const offer = work.coder?.ready === true && !work.busy && !work.starting ? offers(held.spec, held.verdicts, held.tasks).find((offer) => offer.line.id === one.id) : undefined;
    return offer?.part === "change" ? () => work.start([offer]) : undefined;
  };
  const pane = useRef<HTMLElement>(null);
  const beside = line?.id;
  useEffect(() => {
    // Some browsers answer with a promise, which React would take for the way to clean up.
    void pane.current?.scrollIntoView?.({ block: "nearest" });
  }, [beside]);
  const some = waiting > 0 && waiting < held.verdicts.size;
  // The form that started it is gone, and the keyboard's place with it.
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".ls-top .ls-words")?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="ls-case" ref={page}>
      <Top held={held} talk={talk}>
        {!some ? null : (
          <span className="ls-filter" role="group" aria-label="Show">
            <button type="button" aria-pressed={!filtered} onClick={() => setFiltered(false)}>
              All {held.verdicts.size}
            </button>
            <button type="button" aria-pressed={filtered} onClick={() => setFiltered(true)}>
              Needs work {waiting}
            </button>
          </span>
        )}
      </Top>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <div className="ls-columns">
        <Document held={held} only={some && filtered ? needsWork : undefined} checking={work.checking} onCheck={onCheck} startOf={startOf} opened={opened} aside={aside} openTask={openTask} openTeammate={openTeammate} />
        <div className="ls-aside">
          <Answer work={work} talk={talk} />
          <ToDo held={held} work={work} />
          {line === undefined || verdict === undefined ? null : (
            <section ref={pane} className="ls-pane" aria-label={`Line ${numbers(held.spec).get(line.id)}`}>
              <header>
                <h3>Line {numbers(held.spec).get(line.id)}</h3>
                <Button look="quiet" onClick={() => opened.open()}>
                  Close
                </Button>
              </header>
              <p>{line.text}</p>
              <Details
                key={line.id}
                held={held}
                line={line}
                verdict={verdict}
                sample={false}
                onRemove={() => {
                  opened.open();
                  removeLine(held, line);
                }}
                onCheck={onCheck === undefined || work.checking.has(line.id) ? undefined : () => onCheck(line)}
                onStart={startOf(line)}
                openTask={openTask}
                openTeammate={openTeammate}
              />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** The title and how the spec stands. */
function Top({ held, talk, children }: { held: Held; /** The sample has none. */ talk?: Talk; children?: ReactNode }) {
  const own = talk !== undefined;
  const { spec, verdicts, edit } = held;
  const [naming, setNaming] = useState(false);
  const sum = tally(verdicts);
  const head = useRef<HTMLElement>(null);
  // The title when it was opened: another window may rename it meanwhile.
  const [from, setFrom] = useState("");
  const done = () => {
    setNaming(false);
    requestAnimationFrame(() => head.current?.querySelector<HTMLElement>(".ls-words")?.focus({ preventScroll: true }));
  };
  return (
    <header className="ls-top" ref={head}>
      {naming ? (
        <Editor
          label="The title"
          first={from}
          most={LONGEST.title}
          onCancel={done}
          onSave={(title) => {
            if (title.trim() === from || title.trim() === spec.title || edit([{ do: "retitle", title, from }])) done();
            else setFrom(spec.title);
          }}
        />
      ) : (
        <h2>
          {own ? (
            <button type="button" className="ls-words" title="Edit" onClick={() => {
                setFrom(spec.title);
                setNaming(true);
              }}
            >
              {spec.title}
            </button>
          ) : (
            spec.title
          )}
        </h2>
      )}
      <div className="ls-sum">
        <span>{counts(sum)}</span>
        {children}
        {talk === undefined ? null : <Menu held={held} talk={talk} />}
      </div>
    </header>
  );
}

function Menu({ held, talk }: { held: Held; talk: Talk }) {
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState<string>();
  const copy = async () => {
    // `clipboard` is missing on a page served over plain HTTP from another machine.
    const done = await Promise.resolve(navigator.clipboard?.writeText(asMarkdown(held.spec, held.verdicts, held.seen, held.tasks))).then(() => navigator.clipboard !== undefined, () => false);
    setCopied(done ? "Copied" : "This browser didn’t allow it");
    setTimeout(() => setCopied(undefined), 2_500);
  };
  return sure ? (
    <span className="ls-acts" role="group" aria-label="Clear this spec and its proofs?">
      <Button look="danger" autoFocus onClick={() => held.edit([{ do: "clear" }])}>
        Clear it and its proofs
      </Button>
      <Button look="quiet" onClick={() => setSure(false)}>
        Keep it
      </Button>
    </span>
  ) : (
    <span className="ls-acts">
      <Button look="quiet" onClick={() => void copy()}>
        {copied ?? "Copy as Markdown"}
      </Button>
      <Button look="quiet" onClick={() => setSure(true)}>
        New spec
      </Button>
      <SplitToggle split={talk.split}>Spec Checker</SplitToggle>
    </span>
  );
}

/** What the last change did, the way back, and the work that would turn the lines green. */
function ToDo({ held, work, children }: { held: Held; work: Work; children?: ReactNode }) {
  const { spec, verdicts, tasks, undo, takeBack } = held;
  const number = numbers(spec);
  /** The change after which every line was wanted, not only those it cost. */
  const [every, setEvery] = useState<number>();
  const [listing, setListing] = useState(false);
  const due = offers(spec, verdicts, tasks).filter((offer) => !work.checking.has(offer.line.id));
  const all = due.filter((offer) => !offer.alone);
  const struck = undo !== undefined && undo.lost.length > 0 && every !== undo.n ? all.filter((offer) => undo.lost.includes(offer.line.id)) : [];
  const shown = struck.length > 0 ? struck : all;
  /** Lines that aren't true: the user decides whether the project or the line is wrong. */
  const wrong = struck.length > 0 ? [] : due.filter((offer) => offer.alone);
  const changes = shown.filter((offer) => offer.part === "change");
  const able = work.coder?.ready === true;
  const coder = work.coder?.ready === true ? work.coder.name : "";
  const open = struck.length > 0 || listing;
  const bar = useRef<HTMLElement>(null);
  // A removed line takes its button with it. The keyboard goes on from the way back.
  useEffect(() => {
    if (undo !== undefined && (document.activeElement === null || document.activeElement === document.body)) bar.current?.querySelector<HTMLElement>(".ls-undo")?.focus({ preventScroll: true });
  }, [undo]);
  const cost = undo === undefined || undo.lost.length === 0 ? "" : `L${linesNamed(undo.lost.map((id) => number.get(id))).slice(1)} lost ${undo.lost.length === 1 ? "its" : "their"} proof.`;
  if (shown.length === 0 && wrong.length === 0 && undo === undefined && !work.busy) return children ?? null;
  const inState = (state: string) => [...shown, ...wrong].filter((offer) => verdicts.get(offer.line.id)?.state === state).length;
  const named = (part: Offer["part"]) => linesNamed(shown.filter((offer) => offer.part === part).map((offer) => number.get(offer.line.id)));
  const checks = shown.length > changes.length;
  return (
    <section ref={bar} className="ls-todo" data-listing={listing || undefined} aria-label="What to do next">
      {undo === undefined ? null : (
        <div className="ls-news">
          <p>
            {undo.said} {cost === "" ? null : <strong>{cost}</strong>}
          </p>
          <Button className="ls-undo" onClick={takeBack}>
            Undo
          </Button>
        </div>
      )}
      {struck.length > 0 || shown.length + wrong.length === 0 ? null : <h3>{counts({ all: shown.length + wrong.length, proven: 0, yours: 0, broken: inState("broken"), untrue: inState("untrue"), open: inState("open") })}</h3>}
      {wrong.length === 0 ? null : (
        <p>
          {`L${linesNamed(wrong.map((offer) => number.get(offer.line.id))).slice(1)}`} {wrong.length === 1 ? "isn’t true of the project. Open it to correct its words" : "aren’t true of the project. Open one to correct its words"}{able ? " or to have a coder change the project." : ", or change the project."}
        </p>
      )}
      {shown.length === 0 ? null : (
        <>
          {/* What the button does, where the list doesn’t say it. */}
          {listing || changes.length === 0 ? null : <p className="ls-brief" data-listed={open || undefined}>{able ? `${coder} changes the project so that ${named("change")} ${changes.length === 1 ? "is" : "are"} true.${checks ? ` Spec Checker ${struck.length > 0 ? "then " : ""}checks ${named("check")}.` : ""}` : `The project has to change for ${named("change")}.`}</p>}
          {changes.length === 0 && inState("broken") > 0 ? <p className="ls-brief">The text may only have moved, so Spec Checker looks first.</p> : null}
          {!open ? null : <ul>
            {shown.slice(0, 6).map((offer) => (
              <li key={offer.line.id}>
                <span className="ls-who">
                  {offer.part === "change" ? (able ? coder : "You") : "Spec Checker"}
                </span>
                <span>{taskWords(offer, number, shown)}</span>
              </li>
            ))}
            {shown.length > 6 ? <li>And {shown.length - 6} more.</li> : null}
          </ul>}
          <div className="ls-acts">
            {changes.length > 0 && able ? (
              <>
                <Button look="primary" disabled={held.early || work.starting || work.busy} onClick={() => work.start(shown)}>
                  {work.starting ? "Starting" : shown.length === 1 ? "Start this task" : `Start ${shown.length} tasks`}
                </Button>
                <Button className="ls-more-ways" disabled={held.early || work.busy || work.starting} onClick={() => work.check(shown.map((offer) => offer.line))}>
                  Only check
                </Button>
              </>
            ) : (
              <Button look="primary" disabled={held.early || work.busy} onClick={() => work.check(shown.map((offer) => offer.line))}>
                Have Spec Checker check {shown.length === 1 ? "it" : lines(shown.length)}
              </Button>
            )}
            {struck.length === 0 ? (
              <Button look="quiet" className="ls-last" aria-expanded={listing} onClick={() => setListing(!listing)}>
                {listing ? "Hide details" : "Show details"}
              </Button>
            ) : all.length > struck.length ? (
              <Button
                look="quiet"
                className="ls-last"
                onClick={() => {
                  setEvery(undo!.n);
                  setListing(true);
                }}
              >
                Show all {all.length}
              </Button>
            ) : null}
          </div>
          {open && changes.length > 0 && work.coder?.ready === false ? <small>{work.coder.why}</small> : null}
        </>
      )}
      {work.busy ? (
        <p className="ls-busy" role="status">
          Spec Checker is {work.checking.size === 0 ? "working" : `checking ${lines(work.checking.size)}`}.
        </p>
      ) : null}
      {children}
    </section>
  );
}

function taskWords(offer: Offer, number: ReadonlyMap<string, number>, shown: readonly Offer[]): string {
  const line = `line ${number.get(offer.line.id)}`;
  if (offer.part === "change") return `Change the project so that ${line} is true: “${offer.line.text}”`;
  if (offer.after !== null && shown.some((one) => one.part === "change" && one.line.id === offer.after)) return `Then check that ${line} still holds.`;
  return offer.was ? `Check that ${line} still holds.` : `Look for proof of ${line}: “${offer.line.text}”`;
}

/** What Spec Checker said, while the conversation isn’t on screen, or what went wrong. */
function Answer({ work: { answer, dismiss }, talk }: { work: Work; talk: Talk }) {
  if (answer === undefined || (talk.shown && answer.failed === undefined)) return null;
  return (
    <div className="ls-said" role={answer.failed === undefined ? "status" : "alert"} data-failed={answer.failed !== undefined || undefined}>
      <p>
        {answer.failed ?? (
          <>
            <strong>Spec Checker:</strong> {answer.said}
          </>
        )}
      </p>
      <span className="ls-acts">
        {talk.shown ? null : (
          <Button look="quiet" onClick={talk.split.showSide}>
            Show conversation
          </Button>
        )}
        <Button
          look="quiet"
          onClick={() => {
            document.querySelector<HTMLElement>(".ls-adder textarea, #ls-title")?.focus({ preventScroll: true });
            dismiss();
          }}
        >
          Close
        </Button>
      </span>
    </div>
  );
}
