/** The Living Spec (`teammates.sheets`): a sample to try and a place to write your own, then the spec and the work it needs. */
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { type Held, useKept, useSampleSpec, useStoredSpec } from "./api";
import { Document, Editor, listed } from "./document";
import { headingText, isHeading, linesIn, LONGEST, MOST, numbers, type Offer, offers, tally } from "./rules";
import { SAMPLE, TRY } from "./sample";
import { PROVER, useWork, type Work, withIds } from "./work";
import { counts, lines } from "./words";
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
  const fresh = sample.spec.version === SAMPLE.spec.version;
  return (
    <div className="ls-start">
      <h2>Every line says whether it’s still true.</h2>
      {shown ? (
        <section className="ls-case" aria-label="Sample spec">
          <p className="ls-sample">
            <span>
              <strong>Sample.</strong> Change one line and see what it costs.
            </span>
            <Button look="quiet" onClick={() => setHidden("hidden")}>
              Hide sample
            </Button>
          </p>
          <Top held={sample} />
          <Document
            held={sample}
            sample
            checking={NOBODY}
            tryText={
              fresh ? (
                <Button look="primary" className="ls-try" onClick={() => sample.edit([{ do: "reword", id: TRY.line, text: TRY.text, from: TRY.from }], { said: "You changed line 2.", from: TRY.line, edits: [{ do: "reword", id: TRY.line, text: TRY.from, from: TRY.text }] })}>
                  Make it 50,000
                </Button>
              ) : undefined
            }
          />
          {/* One thing to press at a time: the change first, then the work it makes. */}
          {fresh ? null : <ToDo held={sample} work={{ ...work, coder: { ready: true, harness: "", label: "", chosen: true }, busy: false, starting: false, start: () => setTold(true), check: () => setTold(true) }}>
            {told ? <p role="status">This is a sample, so nothing was started. In your own spec, your teammates get to work.</p> : null}
          </ToDo>}
        </section>
      ) : null}
      <Write held={held} work={work}>
        {shown ? null : (
          <Button look="quiet" onClick={() => setHidden("shown")}>
            Show me the sample
          </Button>
        )}
      </Write>
      <Answer work={work} openTeammate={openTeammate} />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
    </div>
  );
}

function Write({ held, work, children }: { held: Held; work: Work; children: ReactNode }) {
  const [title, setTitle] = useKept("living-spec.draft-title", "");
  const [text, setText] = useKept("living-spec.draft", "");
  const found = useMemo(() => linesIn(text), [text]);
  const start = (event: FormEvent) => {
    event.preventDefault();
    // A pasted document's first heading is its title.
    const [first = "", ...rest] = found;
    const named = title.trim() !== "" ? title : isHeading(first) ? headingText(first) : "Our spec";
    const kept = title.trim() === "" && isHeading(first) ? rest : found;
    if (held.edit([{ do: "start", title: named, lines: withIds(kept) }])) {
      setTitle("");
      setText("");
    }
  };
  return (
    <form className="ls-write" onSubmit={start}>
      <h3>Your own spec</h3>
      <label htmlFor="ls-title">What is it about?</label>
      <input id="ls-title" className="ls-field" placeholder="Exporting orders" value={title} maxLength={LONGEST.title} onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor="ls-text">What should be true? One statement on each line.</label>
      <textarea id="ls-text" className="ls-field" rows={4} placeholder={"An export holds at most 10,000 rows.\nIt opens in Excel without a warning."} value={text} onChange={(event) => setText(event.target.value)} />
      <div className="ls-acts">
        <Button type="submit" disabled={found.length === 0}>
          {found.length === 0 ? "Start the spec" : `Start with ${lines(found.length)}`}
        </Button>
        <Button data-busy={work.busy || undefined} disabled={work.busy} onClick={work.draft}>
          {work.busy ? "Prover is reading the project" : "Have Prover draft it from this project"}
        </Button>
        {children}
        {found.length > MOST.lines ? <small>A spec holds {MOST.lines} lines. This is {found.length}.</small> : null}
      </div>
    </form>
  );
}

function Own({ held, work, openTeammate, openTask }: { held: Held; work: Work } & Links) {
  return (
    <div className="ls-case">
      <Top held={held} own />
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Document held={held} checking={work.checking} onCheck={work.busy ? undefined : (line) => work.check([line])} openTask={openTask} />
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
  const done = () => setNaming(false);
  return (
    <header className="ls-top">
      {naming ? (
        <Editor
          label="The title"
          first={spec.title}
          most={LONGEST.title}
          onCancel={done}
          onSave={(title) => {
            if (title.trim() === spec.title || edit([{ do: "retitle", title }])) done();
          }}
        />
      ) : (
        <h2>
          {own ? (
            <button type="button" className="ls-words" title="Edit" onClick={() => setNaming(true)}>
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
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const text = [`# ${held.spec.title}`, "", ...held.spec.lines.map((line) => (isHeading(line.text) ? `\n#${line.text}\n` : `- [${held.verdicts.get(line.id)?.state === "proven" ? "x" : " "}] ${line.text}`))].join("\n");
    await navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false));
    setTimeout(() => setCopied(false), 2_000);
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
        {copied ? "Copied" : "Copy as text"}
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
  const cost = undo === undefined || undo.lost.length === 0 ? "" : `Line${undo.lost.length === 1 ? "" : "s"} ${listed(undo.lost.map((id) => number.get(id)))} lost ${undo.lost.length === 1 ? "its" : "their"} proof.`;
  if (shown.length === 0 && undo === undefined && !work.busy) return children ?? null;
  const once = shown.filter((offer) => offer.was).length;
  return (
    <section ref={bar} className="ls-todo" aria-label="What to do next">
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
      <Announce>{undo === undefined ? "" : `${undo.said} ${cost}`}</Announce>
      {shown.length === 0 ? null : (
        <>
          {struck.length > 0 ? null : <h3>{[once === 0 ? "" : `${lines(once)} lost ${once === 1 ? "its" : "their"} proof`, shown.length === once ? "" : `${lines(shown.length - once)} never proven`].filter(Boolean).join(", ")}</h3>}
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
        <Button look="quiet" onClick={dismiss}>
          Close
        </Button>
      </span>
    </div>
  );
}
