/** The Living Spec (`teammates.sheets`): a sample to try and a place to write your own, then the spec and the work it needs. */
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Button, Loading, Problem } from "./shared/parts";
import { type Held, useKept, useSampleSpec, useStoredSpec } from "./api";
import { Document, Editor } from "./document";
import { headingText, isHeading, linesIn, LONGEST, MOST, numbers, type Offer, offers, tally } from "./rules";
import { SAMPLE, TRY } from "./sample";
import { PROVER, useWork, type Work, withIds } from "./work";
import { counts, lines, linesNamed } from "./words";
import "./living-spec.css";

export default function SpecSheet({ openTeammate, openTask }: Links) {
  const held = useStoredSpec();
  const work = useWork(held);
  const top = useStartAtTop();
  return (
    <div className="ls-root" ref={top}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn’t answering." : "The spec didn’t load."}</Problem>}
      {!held.loaded ? held.failed === undefined ? <Loading label="Loading the spec" /> : null : held.spec.title === "" ? <Start held={held} work={work} openTeammate={openTeammate} /> : <Own held={held} work={work} openTeammate={openTeammate} openTask={openTask} />}
    </div>
  );
}

const NOBODY: ReadonlySet<string> = new Set();

/** Before there is a spec: the sample, ready to change, and the way to a real one. */
function Start({ held, work, openTeammate }: { held: Held; work: Work } & Links) {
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
      <h2>Every line says whether it’s still true.</h2>
      {shown ? (
        <section className="ls-case" aria-label="Sample spec">
          <p className="ls-sample">
            <span>
              <strong>Sample.</strong> Change line 2 and watch what stops being proven.
            </span>
            <Button
              look="quiet"
              onClick={() => {
                setHidden("hidden");
                requestAnimationFrame(() => own.current?.querySelector("input")?.focus());
              }}
            >
              Hide sample
            </Button>
          </p>
          <Top held={sample} />
          <Document
            held={sample}
            sample
            checking={NOBODY}
            tryText={
              ready ? (
                <Button look="primary" className="ls-try" onClick={() => sample.edit([{ do: "reword", id: TRY.line, text: TRY.text, from: TRY.from }], { said: "You changed line 2.", from: TRY.line, edits: [{ do: "reword", id: TRY.line, text: TRY.from, from: TRY.text }] })}>
                  Make it 50,000
                </Button>
              ) : undefined
            }
          />
          {/* One thing to press at a time: the change first, then the work it makes. */}
          {ready && sample.undo === undefined ? null : <ToDo held={sample} work={{ ...work, coder: { ready: true, harness: "", label: "", chosen: true }, busy: false, starting: false, start: () => setTold(true), check: () => setTold(true) }}>
            {told ? <p role="status">This is a sample, so nothing was started. In your own spec, your teammates get to work.</p> : null}
          </ToDo>}
        </section>
      ) : null}
      <div ref={own}>
        <Write held={held} work={work} first={!shown}>
          {shown ? null : (
            <Button look="quiet" onClick={() => setHidden("shown")}>
              Show me the sample
            </Button>
          )}
        </Write>
      </div>
      <Answer work={work} openTeammate={openTeammate} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
    </div>
  );
}

/** While Prover writes the first draft: the page it will fill. */
const Drafting = () => (
  <section className="ls-drafting" role="status">
    <h2>Prover is reading your project.</h2>
    <p>The first lines appear here in a moment. Then it looks for proof of each.</p>
    {[72, 88, 60].map((width) => (
      <div key={width} className="ls-line" data-state="open" data-busy aria-hidden="true">
        <svg className="ls-mark" viewBox="0 0 22 22">
          <circle cx="11" cy="11" r="9.5" />
        </svg>
        <i style={{ width: `${width}%` }} />
      </div>
    ))}
  </section>
);

/** `first`: with the sample away, this is the screen, and its best first step leads. */
function Write({ held, work, first: leads, children }: { held: Held; work: Work; first: boolean; children: ReactNode }) {
  const [title, setTitle] = useKept("living-spec.draft-title", "");
  const [text, setText] = useKept("living-spec.draft", "");
  const found = useMemo(() => linesIn(text), [text]);
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<string>();
  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (starting) return;
    // A pasted document's first heading is its title.
    const [first = "", ...rest] = found;
    const named = title.trim() !== "" ? title : isHeading(first) ? headingText(first) : "Our spec";
    const kept = title.trim() === "" && isHeading(first) ? rest : found;
    setStarting(true);
    const problem = await held.send([{ do: "start", title: named, lines: withIds(kept) }]);
    setStarting(false);
    setRefused(problem);
    if (problem !== undefined) return;
    // This form is gone by now, so the browser's copy goes by hand.
    for (const key of ["living-spec.draft-title", "living-spec.draft"]) localStorage.removeItem(key);
  };
  const draft = (
    <Button look={leads && found.length === 0 ? "primary" : undefined} data-busy={work.busy || undefined} disabled={work.busy} onClick={work.draft}>
      {work.busy ? "Prover is working" : "Have Prover draft it from this project"}
    </Button>
  );
  return (
    <form className="ls-write" data-leads={leads || undefined} onSubmit={(event) => void start(event)}>
      <h3>Your own spec</h3>
      {leads ? <div className="ls-acts">{draft}</div> : null}
      {leads ? <p>Or write it yourself.</p> : null}
      <label htmlFor="ls-title">What is it about?</label>
      <input id="ls-title" className="ls-field" placeholder="Exporting orders" value={title} maxLength={LONGEST.title} onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor="ls-text">What should be true? One statement on each line.</label>
      <textarea id="ls-text" className="ls-field" rows={4} placeholder={"An export holds at most 10,000 rows.\nIt opens in Excel without a warning."} value={text} onChange={(event) => setText(event.target.value)} />
      <div className="ls-acts">
        <Button type="submit" look={leads && found.length > 0 ? "primary" : undefined} disabled={found.length === 0 || starting}>
          {starting ? "Starting" : found.length === 0 ? "Start the spec" : `Start with ${lines(found.length)}`}
        </Button>
        {leads ? null : draft}
        {children}
        {found.length > MOST.lines ? <small>A spec holds {MOST.lines} lines. This is {found.length}.</small> : null}
      </div>
      {refused === undefined ? null : <Problem>{refused}</Problem>}
    </form>
  );
}

function Own({ held, work, openTeammate, openTask }: { held: Held; work: Work } & Links) {
  const page = useRef<HTMLDivElement>(null);
  // The form that started it is gone, and the keyboard's place with it.
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".ls-top .ls-words")?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="ls-case" ref={page}>
      <Top held={held} own />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Document held={held} checking={work.checking} onCheck={work.busy ? undefined : (line) => work.check([line])} openTask={openTask} openTeammate={openTeammate} />
      <Answer work={work} openTeammate={openTeammate} />
      <ToDo held={held} work={work} />
    </div>
  );
}

/** The title and how the spec stands. */
function Top({ held, own = false }: { held: Held; own?: boolean }) {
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
        <span className="ls-bar" aria-hidden="true">
          {[...verdicts].map(([id, { state }]) => (
            <i key={id} data-state={state} />
          ))}
        </span>
        <span>{counts(sum)}</span>
        {own ? <Menu held={held} /> : null}
      </div>
    </header>
  );
}

function Menu({ held }: { held: Held }) {
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState<string>();
  const copy = async () => {
    const text = [`# ${held.spec.title}`, "", ...held.spec.lines.map((line) => (isHeading(line.text) ? `\n#${line.text}\n` : `- [${held.verdicts.get(line.id)?.state === "proven" ? "x" : " "}] ${line.text}`))].join("\n");
    // `clipboard` is missing on a page served over plain HTTP from another machine.
    const done = await Promise.resolve(navigator.clipboard?.writeText(text)).then(() => navigator.clipboard !== undefined, () => false);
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
        {copied ?? "Copy as text"}
      </Button>
      <Button look="quiet" onClick={() => setSure(true)}>
        New spec
      </Button>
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
  const all = offers(spec, verdicts, tasks).filter((offer) => !work.checking.has(offer.line.id));
  const struck = undo !== undefined && undo.lost.length > 0 && every !== undo.n ? all.filter((offer) => undo.lost.includes(offer.line.id)) : [];
  const shown = struck.length > 0 ? struck : all;
  const changes = shown.filter((offer) => offer.part === "change");
  const able = work.coder?.ready === true;
  const open = struck.length > 0 || listing;
  const bar = useRef<HTMLElement>(null);
  // A removed line takes its button with it. The keyboard goes on from the way back.
  useEffect(() => {
    if (undo !== undefined && (document.activeElement === null || document.activeElement === document.body)) bar.current?.querySelector<HTMLElement>(".ls-undo")?.focus({ preventScroll: true });
  }, [undo]);
  const cost = undo === undefined || undo.lost.length === 0 ? "" : `L${linesNamed(undo.lost.map((id) => number.get(id))).slice(1)} lost ${undo.lost.length === 1 ? "its" : "their"} proof.`;
  if (shown.length === 0 && undo === undefined && !work.busy) return children ?? null;
  const inState = (state: string) => shown.filter((offer) => verdicts.get(offer.line.id)?.state === state).length;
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
      {shown.length === 0 ? null : (
        <>
          {struck.length > 0 ? null : <h3>{counts({ all: shown.length, proven: 0, yours: 0, broken: inState("broken"), open: inState("open") })}</h3>}
          {/* Where the list has no space, what the button does in one sentence. */}
          {listing || changes.length === 0 ? null : <p className="ls-brief">{able ? `Coder changes the project for ${named("change")}.${checks ? ` Prover ${struck.length > 0 ? "then " : ""}checks ${named("check")}.` : ""}` : `The project has to change for ${named("change")}.`}</p>}
          {!open ? null : <ul>
            {shown.slice(0, 6).map((offer) => (
              <li key={offer.line.id}>
                <span className="ls-who" data-who={offer.part === "change" && able ? "coder" : offer.part === "change" ? "you" : "prover"}>
                  {offer.part === "change" ? (able ? "Coder" : "You") : "Prover"}
                </span>
                <span>{taskWords(offer, number, shown)}</span>
              </li>
            ))}
            {shown.length > 6 ? <li>And {shown.length - 6} more.</li> : null}
          </ul>}
          <div className="ls-acts">
            {changes.length > 0 && able ? (
              <>
                <Button look="primary" disabled={work.starting || work.busy} onClick={() => work.start(shown)}>
                  {work.starting ? "Starting" : shown.length === 1 ? "Start this task" : `Start ${shown.length} tasks`}
                </Button>
                <Button className="ls-more-ways" disabled={work.busy || work.starting} onClick={() => work.check(shown.map((offer) => offer.line))}>
                  Only check
                </Button>
              </>
            ) : (
              <Button look="primary" disabled={work.busy} onClick={() => work.check(shown.map((offer) => offer.line))}>
                Have Prover check {shown.length === 1 ? "it" : lines(shown.length)}
              </Button>
            )}
            {struck.length === 0 ? (
              <Button look="quiet" className="ls-last" aria-expanded={listing} onClick={() => setListing(!listing)}>
                {listing ? "Hide the list" : "What needs doing?"}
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
          Prover is checking{work.checking.size === 0 ? "" : ` ${lines(work.checking.size)}`}.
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

function Answer({ work: { answer, dismiss }, openTeammate }: { work: Work } & Links) {
  if (answer === undefined) return null;
  return (
    <div className="ls-said" role={answer.failed === undefined ? "status" : "alert"} data-failed={answer.failed !== undefined || undefined}>
      <p>
        {answer.failed ?? (
          <>
            <strong>Prover:</strong> {answer.said}
          </>
        )}
      </p>
      <span className="ls-acts">
        {openTeammate === undefined ? null : (
          <Button look="quiet" onClick={() => openTeammate(PROVER)}>
            Open conversation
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
