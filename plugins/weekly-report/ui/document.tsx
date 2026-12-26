/** The report itself, as a draft to work on or as approved. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Problem } from "./shared/parts";
import { type Links, newId, useStartAtTop } from "./shared/page";
import type { Held } from "./api";
import type { History } from "./history";
import { ageOf, asHtml, asMarkdown, changedSince, type Fact, HEADINGS, leftOut, type Line, LONGEST, MOST, nextOf, openTasks, type Outcome, OUTCOMES, outcomeOf, outline, type Past, type Promised, type Report, type Section, SECTIONS, type Settled, titled, whyOf } from "./rules";
import { Evidence, Remove, ReportLine, Source, tooLong, Words } from "./line";
import { day, happened, many, titleOf } from "./words";

interface Shared {
  readonly history: History | undefined;
  readonly nameOf: (id: string | null) => string | undefined;
  readonly openTask: Links["openTask"];
}

/** What was typed in the two add fields and not added yet, by report, so that a look at another week doesn't lose it. */
const halfTyped = new Map<string, string>();
function useHalf(key: string): readonly [string, (text: string) => void] {
  const [text, setText] = useState(() => halfTyped.get(key) ?? "");
  const set = (now: string) => {
    if (now === "") halfTyped.delete(key);
    else halfTyped.set(key, now);
    setText(now);
  };
  return [text, set];
}

interface DocumentProps extends Shared {
  readonly report: Report;
  readonly held: Held;
  /** What is on record for its stretch, up to `until`. */
  readonly facts: readonly Fact[];
  readonly until: number;
  readonly now: number;
  /** Tells what is half typed in the sample from the same week's own report. */
  readonly name: string;
  readonly inSheet: boolean;
  /** The user just made it, so the keyboard goes to it. */
  readonly arrived?: boolean;
  /** A later report follows this one up. */
  readonly followed?: boolean;
  readonly onForget?: (fact: Fact) => void;
}

export function Document({ report, held, facts, until, now, history, nameOf, openTask, onForget, inSheet, name, arrived = false, followed = false }: DocumentProps) {
  const { act } = held;
  const draft = report.status === "draft";
  const [removed, setRemoved] = useState<{ line: Line; at: number }>();
  const [refused, setRefused] = useState(false);
  const [section, setSection] = useState<Section>("done");
  const [line, setLine] = useHalf(`${name} line`);
  const [promise, setPromise] = useHalf(`${name} promise`);
  const settled = useMemo(() => new Map(report.past.map((one) => [one.id, outcomeOf(draft ? history : undefined, one, until, report.checks)])), [report.past, report.checks, history, until, draft]);
  const settle = (past: Past): Settled => settled.get(past.id) ?? past;
  const open = report.past.filter((one) => settle(one).outcome === null);
  const next = nextOf(report, settle);
  const more = useMemo(() => (draft ? leftOut(report, facts) : []), [draft, report, facts]);
  const sheet = useRef<HTMLElement>(null);
  // The press that opened the report let go of the sheet's own hold.
  const hold = useStartAtTop();
  const root = useCallback(
    (node: HTMLElement | null) => {
      sheet.current = node;
      if (inSheet) hold(node);
    },
    [hold, inSheet],
  );
  useEffect(() => {
    if (arrived) sheet.current?.focus({ preventScroll: true });
  }, []);
  /** Where the keyboard goes once a pressed button is gone: a selector in this report. */
  const then = useRef<string>(undefined);
  useEffect(() => {
    if (then.current === undefined) return;
    const to = sheet.current?.querySelector<HTMLElement>(then.current);
    if (to == null) return;
    then.current = undefined;
    to.focus();
  });
  const own = (text: string) => act({ do: "own", id: newId("own"), section, text });
  const commit = (text: string) => act({ do: "promise", id: newId("promise"), text, task: null, first: report.week });
  const approve = () => {
    // Words that can't be saved as they are would be lost.
    const wrong = sheet.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (wrong != null) return wrong.focus();
    if (open.length > 0) {
      setRefused(true);
      sheet.current?.querySelector<HTMLElement>('.wk-past [data-outcome="open"] button')?.focus();
      return;
    }
    // Typed and not added: the user means it to be in.
    if (line.trim() !== "") own(line);
    if (promise.trim() !== "") commit(promise);
    setLine("");
    setPromise("");
    setRefused(false);
    setRemoved(undefined);
    act({ do: "approve", until, settled: [...settled].map(([id, { outcome, fact }]) => ({ id, outcome: outcome!, fact })) });
    then.current = '[data-status="approved"] .wk-bar [data-look="primary"], .wk-doc[data-status="approved"]';
  };
  const full = report.lines.length >= MOST.lines;
  const unsure = report.lines.filter((one) => one.doubt && !one.edited).length;
  const parts = outline(report, settle);

  return (
    <article ref={root} tabIndex={-1} className="wk-doc" data-status={report.status} aria-label={titleOf(report)}>
      <Bar report={report} until={until} parts={parts} open={open.length} unsure={unsure} approve={approve} reopen={() => { act({ do: "reopen" }); then.current = '.wk-bar [data-look="primary"]'; }} held={held} followed={followed} />
      {refused && open.length > 0 ? <Problem>{open.length === 1 ? "One promise needs" : `${open.length} promises need`} an answer first: done, not yet or dropped?</Problem> : null}
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {draft && report.lines.length > 0 && !report.lines.some((one) => one.edited) ? <p className="wk-meta">Press any line to change its words.</p> : null}
      {report.past.length === 0 ? null : (
        <section className="wk-past">
          <h3>{HEADINGS.past}</h3>
          <ul>
            {report.past.map((one) => (
              <PastLine key={one.id} past={one} week={report.week} now={settle(one)} wanted={refused} draft={draft} act={act} nameOf={nameOf} openTask={openTask} />
            ))}
          </ul>
        </section>
      )}
      {draft && report.wording === "titles" && report.lines.some((one) => one.fact !== null) ? <p className="wk-meta">No model was available to word these, so they use the titles on record.</p> : null}
      {SECTIONS.map((section) => {
        const lines = report.lines.filter((one) => one.section === section);
        const gone = removed?.line.section === section && !report.lines.some((one) => one.id === removed.line.id) ? removed : undefined;
        if (lines.length === 0 && gone === undefined) return null;
        return (
          <section key={section}>
            <h3>{HEADINGS[section]}</h3>
            <ul>
              {lines.map((one) => (
                <ReportLine
                  key={one.id}
                  line={one}
                  changed={draft && one.fact !== null && history !== undefined ? changedSince(history, one.fact, now) : undefined}
                  nameOf={nameOf}
                  openTask={openTask}
                  onSave={draft ? (text) => act({ do: "write", line: one.id, text }) : undefined}
                  onChecked={() => {
                    act({ do: "checked", line: one.id });
                    then.current = `[data-line="${CSS.escape(one.id)}"] .wk-source:not([data-warn])`;
                  }}
                  onRemove={() => {
                    setRemoved({ line: one, at: report.lines.indexOf(one) });
                    act({ do: "remove", line: one.id });
                  }}
                />
              ))}
              {gone === undefined ? null : (
                <Gone
                  onUndo={() => {
                    act({ do: "restore", ...gone });
                    setRemoved(undefined);
                    then.current = `[data-line="${CSS.escape(gone.line.id)}"] textarea`;
                  }}
                />
              )}
            </ul>
          </section>
        );
      })}
      {!draft && report.lines.length === 0 ? <p className="wk-meta">No lines for this week.</p> : null}
      {draft ? <OwnLine text={line} onText={setLine} section={section} onSection={setSection} onAdd={own} full={full} empty={report.lines.length === 0} /> : null}
      {draft && more.length > 0 ? <LeftOut facts={more} full={full} act={act} nameOf={nameOf} openTask={openTask} onForget={onForget} /> : null}
      {draft || next.all.length > 0 ? <Next report={report} next={next} text={promise} onText={setPromise} onAdd={commit} history={history} now={now} draft={draft} act={act} then={then} /> : null}
      {draft ? <Discard onDiscard={() => act({ do: "discard" })} /> : null}
    </article>
  );
}

/** Where something was removed a moment ago. */
const Gone = ({ onUndo }: { onUndo: () => void }) => (
  <li className="wk-gone">
    Removed.{" "}
    <Button look="quiet" autoFocus onClick={onUndo}>
      Undo
    </Button>
  </li>
);

interface BarProps {
  readonly report: Report;
  readonly until: number;
  readonly parts: ReturnType<typeof outline>;
  readonly open: number;
  readonly unsure: number;
  readonly approve: () => void;
  readonly reopen: () => void;
  readonly held: Held;
  readonly followed: boolean;
}
/** Stays in view: how the report stands, what isn't saved, and what to do with it. */
function Bar({ report, until, parts, open, unsure, approve, reopen, held, followed }: BarProps) {
  const [said, setSaid] = useState("");
  const [byHand, setByHand] = useState<string>();
  const approved = report.status === "approved";
  const title = titleOf(report);
  const { unsaved } = held;
  // The first millisecond after the last report, which ended with its Sunday, say.
  const from = day(report.from + 1);
  const covers = approved ? `${from} to ${day(report.until)}` : `${from} to ${Date.now() - until < 86_400_000 ? "now" : day(until)}`;
  const counts = approved ? "" : `, ${report.lines.length} of ${MOST.lines} lines${unsure === 0 ? "" : `, ${unsure} to check`}`;
  const copy = async (markdown: boolean) => {
    const text = asMarkdown(title, parts);
    try {
      if (markdown || typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([asHtml(title, parts)], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      setByHand(undefined);
      const missing = open === 0 ? "" : ` ${many(open, "promise")} ${open === 1 ? "has" : "have"} no answer yet.`;
      setSaid(`${markdown ? "Copied as Markdown." : "Copied."}${missing}`);
      setTimeout(() => setSaid(""), missing === "" ? 2_500 : 8_000);
    } catch {
      setByHand(text);
    }
  };
  return (
    <>
      <header className="wk-bar">
        <p>
          <span className="wk-state">{approved ? "Approved" : "Draft"}</span>
          <small>{said !== "" ? said : `${approved ? "Covers " : ""}${covers}${counts}`}</small>
        </p>
        <div className="wk-buttons">
          {!approved ? null : followed ? (
            <span className="wk-meta">The next report follows this one up</span>
          ) : (
            <Button look="quiet" disabled={held.busy} onClick={reopen}>
              Reopen
            </Button>
          )}
          <Button look="quiet" data-extra onClick={() => void copy(true)}>
            Copy Markdown
          </Button>
          <Button look={approved ? "primary" : undefined} onClick={() => void copy(false)}>
            Copy
          </Button>
          {approved ? null : (
            <Button look="primary" onClick={approve}>
              Approve
            </Button>
          )}
        </div>
        {unsaved === undefined ? null : (
          <div role="alert" className="wk-unsaved">
            <span>
              {many(unsaved.count, "change")} not saved yet, kept on this page. {unsaved.why}
            </span>
            <Button onClick={unsaved.retry}>Save again</Button>
          </div>
        )}
      </header>
      <Announce>{said !== "" ? said : approved && !held.busy ? "Approved" : ""}</Announce>
      {byHand === undefined ? null : (
        <label className="wk-byhand">
          The browser didn’t allow copying. Select the text and copy it yourself.
          <textarea readOnly autoFocus rows={8} value={byHand} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}

/** Throws the draft away, once the user has said so twice. */
function Discard({ onDiscard }: { onDiscard: () => void }) {
  const [sure, setSure] = useState<boolean>();
  return (
    <footer className="wk-foot">
      {sure ? (
        <>
          <Button look="danger" autoFocus onClick={onDiscard}>
            Discard for good
          </Button>
          <Button look="quiet" onClick={() => setSure(false)}>
            Keep it
          </Button>
        </>
      ) : (
        <Button key="ask" look="quiet" autoFocus={sure === false} onClick={() => setSure(true)}>
          Discard this draft
        </Button>
      )}
    </footer>
  );
}

const STATE = { queued: "Not started", working: "Under way", waiting: "Waiting", done: "Finished", failed: "Failed", stopped: "Stopped" } as const;

function PastLine({ past, week, now, wanted, draft, act, nameOf, openTask }: { past: Past; week: string; now: Settled; wanted: boolean; draft: boolean; act: Held["act"] } & Omit<Shared, "history">) {
  const age = ageOf(past, week);
  const { outcome, fact, state, doubt } = now;
  const why = whyOf(past, now);
  const unsure = doubt !== undefined && outcome === null;
  const late = outcome === "not" || outcome === "dropped";
  // The reason has its own field below.
  const words = doubt ?? (late && fact?.kind === "failed" && why !== "" ? "" : (fact?.words ?? ""));
  const record = fact === null ? (state === undefined ? undefined : `On record: ${STATE[state].toLowerCase()}`) : `${happened(fact)}${words === "" ? "" : ` · “${words}”`}`;
  return (
    <li className="wk-line" data-outcome={outcome ?? "open"}>
      <div className="wk-line-top">
        <p className="wk-words">{past.text}</p>
        {draft ? (
          <div className="wk-outcomes" role="group" aria-label={`What became of: ${past.text}`} data-wanted={(wanted && outcome === null) || undefined}>
            {(Object.keys(OUTCOMES) as Outcome[]).map((one) => (
              <button key={one} type="button" aria-pressed={outcome === one} onClick={() => act({ do: "outcome", past: past.id, outcome: one })}>
                {OUTCOMES[one]}
              </button>
            ))}
          </div>
        ) : (
          <span className="wk-outcome">{outcome === null ? "" : OUTCOMES[outcome]}</span>
        )}
      </div>
      {age === undefined || outcome === "done" ? null : <p className="wk-age">{age}</p>}
      {fact !== null ? (
        <Source
          warn={unsure}
          summary={
            <>
              {unsure ? <strong>Check this. </strong> : null}
              {record}
            </>
          }
        >
          <Evidence fact={fact} quote={doubt} nameOf={nameOf} openTask={openTask} />
        </Source>
      ) : (
        <p className="wk-meta">{record ?? (outcome === null ? "Nothing on record. What became of it?" : draft ? "Your answer" : "")}</p>
      )}
      {wanted && outcome === null ? <p className="wk-age">Answer this before you approve.</p> : null}
      {!late || (!draft && why === "") ? null : (
        <div className="wk-why">
          <Words value={why} label={`Why: ${past.text}`} empty="Why, in a few words" onSave={draft ? (text) => act({ do: "why", past: past.id, text }) : undefined} />
        </div>
      )}
      {draft && outcome === "not" ? (
        <p className="wk-again">
          {past.again === false ? "Not promised again." : "Carried over to Next."}
          <Button look="quiet" onClick={() => act({ do: "again", past: past.id, on: past.again === false })}>
            {past.again === false ? "Promise it again" : "Let it go"}
          </Button>
        </p>
      ) : null}
    </li>
  );
}

/** A field with an Add button, for what isn't on record. */
function Add({ label, hint, full, text, onText, onAdd, children }: { /** Why nothing more fits. */ full: string | undefined; label: string; hint: string; text: string; onText: (text: string) => void; onAdd: (text: string) => void; children?: ReactNode }) {
  const over = text.trim() === "" ? undefined : (full ?? tooLong(text));
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "" || over !== undefined) return;
    onAdd(text);
    onText("");
  };
  return (
    <>
      <form className="wk-own" onSubmit={add}>
        <input className="wk-field" aria-label={label} aria-invalid={over !== undefined || undefined} placeholder={hint} value={text} onChange={(event) => onText(event.target.value)} />
        {children}
        <Button type="submit" disabled={text.trim() === "" || over !== undefined}>
          Add
        </Button>
      </form>
      {over === undefined ? null : (
        <p role="alert" className="wk-age">
          {over}
        </p>
      )}
    </>
  );
}

const FULL_REPORT = "Ten lines is the most a report holds. Remove one to add another.";
function OwnLine({ section, onSection, full, empty, ...field }: { text: string; onText: (text: string) => void; section: Section; onSection: (section: Section) => void; onAdd: (text: string) => void; full: boolean; empty: boolean }) {
  if (full && field.text === "") return <p className="wk-meta">{FULL_REPORT}</p>;
  return (
    <Add label="A line of your own" hint={empty ? "Write the first line" : "Add something that isn’t on record"} full={full ? FULL_REPORT : undefined} {...field}>
      <select className="wk-field" aria-label="Where it goes" value={section} onChange={(event) => onSection(event.target.value as Section)}>
        {SECTIONS.map((one) => (
          <option key={one} value={one}>
            {HEADINGS[one]}
          </option>
        ))}
      </select>
    </Add>
  );
}

const TONE: Partial<Record<Fact["kind"], string>> = { failed: "Failed", waiting: "Waiting", decided: "Answered", reply: "Reply" };

function LeftOut({ facts, full, act, nameOf, openTask, onForget }: { facts: readonly Fact[]; full: boolean; act: Held["act"]; onForget: ((fact: Fact) => void) | undefined } & Omit<Shared, "history">) {
  const failed = facts.filter((fact) => fact.kind === "failed").length;
  return (
    <details className="wk-left">
      <summary>
        {facts.length} more on record, not in the report
        {failed === 0 ? null : <span className="wk-flag">{many(failed, "failure")}</span>}
      </summary>
      <ul>
        {facts.map((fact) => (
          <li key={fact.key} className="wk-line">
            <div className="wk-line-top">
              <p className="wk-words">{titled(fact)}</p>
              {fact.kind === "reply" && onForget !== undefined ? <Remove label={`Let go of: ${fact.title}`} onClick={() => onForget(fact)} /> : null}
              <Button disabled={full} aria-label={`Add: ${fact.title}`} onClick={() => act({ do: "bring", fact })}>
                Add
              </Button>
            </div>
            <Source summary={`${TONE[fact.kind] === undefined ? "" : `${TONE[fact.kind]} · `}${happened(fact)}`}>
              <Evidence fact={fact} nameOf={nameOf} openTask={openTask} />
            </Source>
          </li>
        ))}
      </ul>
    </details>
  );
}

interface NextProps {
  readonly report: Report;
  readonly next: ReturnType<typeof nextOf>;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onAdd: (text: string) => void;
  readonly history: History | undefined;
  readonly now: number;
  readonly draft: boolean;
  readonly act: Held["act"];
  readonly then: { current: string | undefined };
}
function Next({ report, next, text, onText, onAdd, history, now, draft, act, then }: NextProps) {
  const [removed, setRemoved] = useState<Promised>();
  const carried = new Set(next.carried.map((one) => one.id));
  const full = next.all.length >= MOST.promises;
  const taken = new Set([...report.next, ...report.past].flatMap((one) => one.task?.taskId ?? []));
  const offers = draft && !full && history !== undefined ? openTasks(history, now).filter((task) => !taken.has(task.id)).slice(0, 4) : [];
  const remove = (one: Promised) => {
    setRemoved(one);
    act(carried.has(one.id) ? { do: "again", past: one.id, on: false } : { do: "unpromise", promise: one.id });
  };
  const restore = (one: Promised) => {
    act(report.past.some((past) => past.id === one.id) ? { do: "again", past: one.id, on: true } : { do: "promise", ...one });
    setRemoved(undefined);
    then.current = `[data-line="${CSS.escape(one.id)}"] .wk-remove`;
  };
  return (
    <section className="wk-next">
      <h3>{HEADINGS.next}</h3>
      {draft ? <p className="wk-meta">Your next report starts with these and says what became of each.</p> : null}
      <ul>
        {next.all.map((one) => (
          <li key={one.id} className="wk-line" data-line={one.id}>
            <div className="wk-line-top">
              <Words value={one.text} label={`Promise: ${one.text}`} onSave={draft && !carried.has(one.id) ? (words) => act({ do: "reword", promise: one.id, text: words }) : undefined} />
              {draft ? <Remove label={`Remove: ${one.text}`} onClick={() => remove(one)} /> : null}
            </div>
            {!draft || (one.task === null && !carried.has(one.id)) ? null : <p className="wk-meta">{[carried.has(one.id) ? "Carried over" : "", one.task === null ? "" : "Updates itself when the task finishes"].filter(Boolean).join(" · ")}</p>}
          </li>
        ))}
        {removed === undefined || !draft || next.all.some((one) => one.id === removed.id) ? null : <Gone onUndo={() => restore(removed)} />}
      </ul>
      {next.all.length > MOST.promises ? <p className="wk-age">{MOST.promises} promises is the most a report makes. Remove {next.all.length - MOST.promises}.</p> : null}
      {!draft || (full && text === "") ? null : <Add label="A promise for next time" hint="What will be done by the next report?" full={full ? "Five promises is the most a report makes. Remove one to add another." : undefined} text={text} onText={onText} onAdd={onAdd} />}
      {offers.length === 0 ? null : (
        <div className="wk-offers">
          <span>Still open:</span>
          {offers.map((task) => (
            <Button key={task.id} aria-label={`Promise: ${task.title}`} onClick={() => act({ do: "promise", id: newId("promise"), text: task.title.slice(0, LONGEST.line), task: { sessionId: task.sessionId, taskId: task.id, title: task.title }, first: report.week })}>
              <span>{task.title}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
