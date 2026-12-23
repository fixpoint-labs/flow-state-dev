/** The report itself, as a draft to work on or as approved. */
import { type FormEvent, useCallback, useMemo, useRef, useState } from "react";
import { Announce, Button, Problem } from "./shared/parts";
import { type Links, newId, useStartAtTop } from "./shared/page";
import type { Held } from "./api";
import type { History } from "./history";
import { ageOf, asHtml, asMarkdown, changedSince, type Fact, HEADINGS, leftOut, type Line, LONGEST, MOST, openTasks, type Outcome, OUTCOMES, outcomeOf, outline, type Past, type Report, type Section, SECTIONS, titled } from "./rules";
import { Evidence, Remove, ReportLine, Source, Words } from "./line";
import { day, happened, many, titleOf } from "./words";

interface Shared {
  readonly history: History | undefined;
  readonly nameOf: (id: string | null) => string | undefined;
  readonly openTask: Links["openTask"];
}

export function Document({ report, held, facts, until, history, nameOf, openTask, onForget, inSheet }: Shared & { inSheet: boolean; report: Report; held: Held; /** What is on record for its stretch, up to `until`. */ facts: readonly Fact[]; until: number; onForget?: (fact: Fact) => void }) {
  const { act } = held;
  const draft = report.status === "draft";
  const [removed, setRemoved] = useState<{ line: Line; at: number }>();
  const [refused, setRefused] = useState(false);
  const settled = useMemo(() => new Map(report.past.map((one) => [one.id, outcomeOf(draft ? history : undefined, one, until)])), [report.past, history, until, draft]);
  const open = report.past.filter((one) => settled.get(one.id)!.outcome === null);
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
  const approve = () => {
    if (open.length > 0) {
      setRefused(true);
      sheet.current?.querySelector<HTMLElement>('.wk-past [data-outcome="open"] button')?.focus();
      return;
    }
    setRefused(false);
    setRemoved(undefined);
    act({ do: "approve", until, settled: [...settled].map(([id, { outcome, fact }]) => ({ id, outcome: outcome!, fact })) });
  };
  const own = (section: Section, text: string) => act({ do: "own", id: newId("own"), section, text });
  const full = report.lines.length >= MOST.lines;

  return (
    <article ref={root} className="wk-doc" data-status={report.status} aria-label={titleOf(report)}>
      <Bar report={report} until={until} settled={settled} approve={approve} act={act} busy={held.busy} />
      {refused && open.length > 0 ? <Problem>{open.length === 1 ? "One promise needs" : `${open.length} promises need`} an answer first: done, not yet or dropped?</Problem> : null}
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {report.past.length === 0 ? null : (
        <section className="wk-past">
          <h3>{HEADINGS.past}</h3>
          <ul>
            {report.past.map((one) => (
              <PastLine key={one.id} past={one} week={report.week} now={settled.get(one.id)!} wanted={refused} draft={draft} carried={report.next.some((next) => next.id === one.id)} full={report.next.length >= MOST.promises} act={act} nameOf={nameOf} openTask={openTask} />
            ))}
          </ul>
        </section>
      )}
      {draft && report.wording === "titles" && report.lines.some((line) => line.fact !== null) ? <p className="wk-meta">No model was available to word these, so they use the titles on record.</p> : null}
      {SECTIONS.map((section) => {
        const lines = report.lines.filter((line) => line.section === section);
        const gone = removed?.line.section === section && !report.lines.some((line) => line.id === removed.line.id) ? removed : undefined;
        if (lines.length === 0 && gone === undefined) return null;
        return (
          <section key={section}>
            <h3>{HEADINGS[section]}</h3>
            <ul>
              {lines.map((line) => (
                <ReportLine
                  key={line.id}
                  line={line}
                  changed={draft && line.fact !== null && history !== undefined ? changedSince(history, line.fact, until) : undefined}
                  nameOf={nameOf}
                  openTask={openTask}
                  onSave={draft ? (text) => act({ do: "write", line: line.id, text }) : undefined}
                  onRemove={() => {
                    setRemoved({ line, at: report.lines.indexOf(line) });
                    act({ do: "remove", line: line.id });
                  }}
                />
              ))}
              {gone === undefined ? null : (
                <li className="wk-gone">
                  Removed.{" "}
                  <Button
                    look="quiet"
                    autoFocus
                    onClick={() => {
                      act({ do: "restore", ...gone });
                      setRemoved(undefined);
                    }}
                  >
                    Undo
                  </Button>
                </li>
              )}
            </ul>
          </section>
        );
      })}
      {!draft && report.lines.length === 0 ? <p className="wk-meta">No lines for this week.</p> : null}
      {draft ? <OwnLine onAdd={own} full={full} empty={report.lines.length === 0} /> : null}
      {draft && more.length > 0 ? <LeftOut facts={more} full={full} act={act} nameOf={nameOf} openTask={openTask} onForget={onForget} /> : null}
      {draft || report.next.length > 0 ? <Next report={report} history={history} until={until} draft={draft} act={act} /> : null}
      {draft ? <Discard onDiscard={() => act({ do: "discard" })} /> : null}
    </article>
  );
}

function Bar({ report, until, settled, approve, act, busy }: { report: Report; until: number; settled: ReadonlyMap<string, { readonly outcome: Outcome | null }>; approve: () => void; act: Held["act"]; busy: boolean }) {
  const [said, setSaid] = useState("");
  const [byHand, setByHand] = useState<string>();
  const parts = outline(report, (past) => settled.get(past.id)?.outcome ?? past.outcome);
  const title = titleOf(report);
  const copy = async (markdown: boolean) => {
    const text = asMarkdown(title, parts);
    try {
      if (markdown || typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([asHtml(title, parts)], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      setByHand(undefined);
      setSaid(markdown ? "Copied as Markdown" : "Copied");
      setTimeout(() => setSaid(""), 2_500);
    } catch {
      setByHand(text);
    }
  };
  const approved = report.status === "approved";
  return (
    <>
      <header className="wk-bar">
        <p>
          <span className="wk-state">{approved ? "Approved" : "Draft"}</span>
          <small>{approved ? day(report.until) : `${day(report.from)} to ${Date.now() - until < 86_400_000 ? "now" : day(until)}, ${report.lines.length} of ${MOST.lines} lines`}</small>
        </p>
        <div className="wk-buttons">
          {approved ? (
            <Button look="quiet" disabled={busy} onClick={() => act({ do: "reopen" })}>
              Reopen
            </Button>
          ) : null}
          <Button look="quiet" onClick={() => void copy(true)}>
            Copy Markdown
          </Button>
          <Button look={approved ? "primary" : undefined} onClick={() => void copy(false)}>
            {said === "" ? "Copy" : said}
          </Button>
          {approved ? null : (
            <Button look="primary" onClick={approve}>
              Approve
            </Button>
          )}
        </div>
      </header>
      <Announce>{said}</Announce>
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
  const [sure, setSure] = useState(false);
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
        <Button look="quiet" onClick={() => setSure(true)}>
          Discard this draft
        </Button>
      )}
    </footer>
  );
}

const STATE = { queued: "Not started", working: "Under way", waiting: "Waiting", done: "Finished", failed: "Failed", stopped: "Stopped" } as const;

function PastLine({ past, week, now, wanted, draft, carried, full, act, nameOf, openTask }: { past: Past; week: string; now: ReturnType<typeof outcomeOf>; wanted: boolean; draft: boolean; carried: boolean; full: boolean; act: Held["act"] } & Omit<Shared, "history">) {
  const age = ageOf(past, week);
  const { outcome, fact, state } = now;
  const record = fact === null ? (state === undefined ? undefined : `On record: ${STATE[state].toLowerCase()}`) : `${happened(fact)}${fact.words === "" ? "" : ` · “${fact.words}”`}`;
  return (
    <li className="wk-line" data-outcome={outcome ?? "open"}>
      <div className="wk-line-top">
        <p className="wk-words">
          {past.text}
        </p>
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
        <Source summary={record}>
          <Evidence fact={fact} nameOf={nameOf} openTask={openTask} />
        </Source>
      ) : (
        <p className="wk-meta">{record ?? (outcome === null ? "Nothing on record. What became of it?" : draft ? "Your answer" : "")}</p>
      )}
      {wanted && outcome === null ? <p className="wk-age">Answer this before you approve.</p> : null}
      {draft && outcome === "not" ? (
        <Button className="wk-carry" disabled={carried || full} onClick={() => act({ do: "promise", id: past.id, text: past.text, task: past.task, first: past.first })}>
          {carried ? "Promised again below" : "Promise it again"}
        </Button>
      ) : null}
    </li>
  );
}

function OwnLine({ onAdd, full, empty }: { onAdd: (section: Section, text: string) => void; full: boolean; empty: boolean }) {
  const [text, setText] = useState("");
  const [section, setSection] = useState<Section>("done");
  if (full) return <p className="wk-meta">Ten lines is the most a report holds. Remove one to add another.</p>;
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return;
    onAdd(section, text);
    setText("");
  };
  return (
    <form className="wk-own" onSubmit={add}>
      <input className="wk-field" aria-label="A line of your own" placeholder={empty ? "Write the first line" : "Add something that isn’t on record"} maxLength={LONGEST.line} value={text} onChange={(event) => setText(event.target.value)} />
      <select className="wk-field" aria-label="Where it goes" value={section} onChange={(event) => setSection(event.target.value as Section)}>
        {SECTIONS.map((one) => (
          <option key={one} value={one}>
            {HEADINGS[one]}
          </option>
        ))}
      </select>
      <Button type="submit" disabled={text.trim() === ""}>
        Add
      </Button>
    </form>
  );
}

const TONE: Partial<Record<Fact["kind"], string>> = { failed: "Failed", waiting: "Waiting", decided: "Answered", reply: "Reply" };

function LeftOut({ facts, full, act, nameOf, openTask, onForget }: { facts: readonly Fact[]; full: boolean; act: Held["act"]; onForget: ((fact: Fact) => void) | undefined } & Omit<Shared, "history">) {
  const failed = facts.filter((fact) => fact.kind === "failed").length;
  return (
    <details className="wk-left">
      <summary>
        Left out: {facts.length}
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

function Next({ report, history, until, draft, act }: { report: Report; history: History | undefined; until: number; draft: boolean; act: Held["act"] }) {
  const [text, setText] = useState("");
  const full = report.next.length >= MOST.promises;
  const taken = new Set([...report.next, ...report.past].flatMap((one) => one.task?.taskId ?? []));
  const offers = draft && !full && history !== undefined ? openTasks(history, until).filter((task) => !taken.has(task.id)).slice(0, 4) : [];
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return;
    act({ do: "promise", id: newId("promise"), text, task: null, first: report.week });
    setText("");
  };
  return (
    <section className="wk-next">
      <h3>{HEADINGS.next}</h3>
      {draft ? <p className="wk-meta">Your next report starts with these and says what became of each.</p> : null}
      <ul>
        {report.next.map((one) => (
          <li key={one.id} className="wk-line">
            <div className="wk-line-top">
              <Words value={one.text} label={`Promise: ${one.text}`} onSave={draft ? (words) => act({ do: "reword", promise: one.id, text: words }) : undefined} />
              {draft ? <Remove label={`Remove: ${one.text}`} onClick={() => act({ do: "unpromise", promise: one.id })} /> : null}
            </div>
            {one.task === null ? null : <p className="wk-meta">Followed by its task</p>}
          </li>
        ))}
      </ul>
      {!draft || full ? null : (
        <form className="wk-own" onSubmit={add}>
          <input className="wk-field" aria-label="A promise for next time" placeholder="What will be done by the next report?" maxLength={LONGEST.line} value={text} onChange={(event) => setText(event.target.value)} />
          <Button type="submit" disabled={text.trim() === ""}>
            Add
          </Button>
        </form>
      )}
      {offers.length === 0 ? null : (
        <div className="wk-offers">
          <span>Still open:</span>
          {offers.map((task) => (
            <Button key={task.id} aria-label={`Promise: ${task.title}`} onClick={() => act({ do: "promise", id: newId("promise"), text: task.title, task: { sessionId: task.sessionId, taskId: task.id }, first: report.week })}>
              <span>{task.title}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
