/** History: what your team decided, finished and failed since a day, a copy of it to paste as an update, and a search of the past month. */
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Announce, Button, Problem, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useNow } from "./api";
import { usePast } from "./archive";
import { causesOf, type Failure, find, type Found, type History as Record, isEmpty, MONTH, type Said, short, type Since, since, startOfDay, type Task } from "./past";
import type { Teammate } from "./rules";
import { Shapes } from "./shapes";
import { useLeft } from "./store";
import { before, contextOf, fateOf, fullDate, isNothing, quoteOf, span, stateWords, stopOf, summaryOf, updateOf, when } from "./telling";
import { Checking, nameIn, Section } from "./work";

const STARTS = [["Yesterday", 1], ["7 days", 7], ["30 days", 30]] as const;
type Start = (typeof STARTS)[number][0];
const daysAgo = (now: number, days: number) => {
  const day = new Date(startOfDay(now));
  return Math.max(day.setDate(day.getDate() - days), now - MONTH);
};
type Names = (id: string | undefined) => string | undefined;
type Links = Partial<Pick<WorkstationLinks, "openTask">>;

export function History({ team, openTask }: { team: readonly Teammate[] } & Links) {
  const { history, progress, unread, current, failed, refresh } = usePast();
  const names = useMemo(() => (id: string | undefined) => (id === undefined ? undefined : nameIn(team, id)), [team]);
  const missing = unread === 0 ? undefined : `${unread === 1 ? "1 conversation" : `${unread} conversations`} couldn’t be read, so some of this may be missing.`;
  const old = failed === undefined ? undefined : "This may be out of date. Workstation isn’t answering.";
  const early = current || failed !== undefined ? undefined : "The newest was still being read, so some of this may be missing.";
  return (
    <div className="of-history">
      {failed === undefined ? null : <Problem onRetry={refresh}>{history === undefined ? "Your history didn’t load." : old}</Problem>}
      {history === undefined ? (
        failed === undefined ? <Reading progress={progress} /> : null
      ) : (
        <>
          {missing === undefined ? null : <Problem onRetry={refresh}>{missing}</Problem>}
          {isEmpty(history) ? (
            <p className="of-quiet of-nothing">{current ? "Nothing here yet. Once your team has work, this lists what was decided, finished and failed, and you can copy it as an update." : <Checking />}</p>
          ) : (
            <Told history={history} names={names} current={current} gaps={[missing, old, early].filter(Boolean).join(" ") || undefined} openTask={openTask} />
          )}
        </>
      )}
    </div>
  );
}

function Reading({ progress }: { progress: { readonly done: number; readonly of: number } | undefined }) {
  return (
    <div role="status" aria-label="Reading your history">
      <p className="of-quiet">{progress === undefined || progress.of < 2 ? "Reading your conversations." : `Reading conversation ${Math.min(progress.done + 1, progress.of)} of ${progress.of}.`}</p>
      <div className="of-work" aria-hidden>
        <div className="of-column">
          <Shapes of="rows" />
        </div>
        <div className="of-column">
          <Shapes of="rows" />
        </div>
      </div>
    </div>
  );
}

function Told({ history, current, names, gaps, openTask }: { history: Record; current: boolean; names: Names; gaps: string | undefined } & Links) {
  const tick = useNow(30_000);
  // Never before the last thing recorded: Workstation's clock can be ahead of this one.
  const now = useMemo(() => Math.max(Date.now(), ...[history.said, history.questions, history.tasks.flatMap((task) => task.steps)].flatMap((all) => all.map((one) => one.at))), [tick, history]);
  const [start, setStart] = useLeft<Start>("history.start", "7 days");
  const [query, setQuery] = useLeft("history.query", "");
  const from = daysAgo(now, STARTS.find(([name]) => name === start)![1]);
  const changed = useMemo(() => since(history, from, now), [history, from, now]);
  const found = useMemo(() => (query.trim() === "" ? undefined : find(history, query, now - MONTH, names)), [history, query, now, names]);
  const tasks = useMemo(() => new Map(history.tasks.map((task) => [task.key, task])), [history]);
  const shared: Shared = { now, names, tasks, openTask };
  const summary = found === undefined ? `Since ${fullDate(from)}: ${!current && isNothing(changed) ? "checking for anything new" : lower(summaryOf(changed, now))}` : `${found.length === 1 ? "1 match" : `${found.length} matches`} in the last 30 days${found.length > 1 ? ", newest first" : ""}.`;
  return (
    <>
      <div className="of-history-bar">
        <input type="search" className="wsp-field" aria-label="Find a decision, a question or a task" placeholder="Find a decision, a question or a task" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === "Escape" && setQuery("")} />
        {found !== undefined ? null : (
          <>
            <span className="of-views" role="group" aria-label="Since">
              {STARTS.map(([name]) => (
                <button key={name} type="button" aria-pressed={name === start} onClick={() => setStart(name)}>
                  {name}
                </button>
              ))}
            </span>
            {isNothing(changed) ? null : <CopyUpdate text={() => updateOf({ since: changed, from, now, nameOf: names, titleOf: (id) => tasks.get(id)?.title, gaps })} />}
          </>
        )}
      </div>
      <p className="of-history-sum">{summary}</p>
      {found === undefined ? !current && isNothing(changed) ? null : <Changed history={history} since={changed} {...shared} /> : found.length === 0 ? <p className="of-quiet">Try fewer words.</p> : <Matches found={found} {...shared} />}
      <Announce>{summary}</Announce>
    </>
  );
}
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

interface Shared extends Links {
  readonly now: number;
  readonly names: Names;
  readonly tasks: ReadonlyMap<string, Task>;
}

function Changed({ history, since: { failed, decided, told, finished, stopped }, ...shared }: { history: Record; since: Since } & Shared) {
  const { now, names, tasks, openTask } = shared;
  if ([failed, decided, told, finished, stopped].every((part) => part.length === 0)) return <p className="of-quiet">Nothing was decided, finished, stopped or failed since then.</p>;
  const by = (id: string | undefined, ...more: (string | undefined)[]) => [names(id), ...more].filter(Boolean).join(" · ");
  return (
    <div className="of-work">
      <div className="of-column">
        <Part title="Failed" of={failed}>
          {({ failure, task, state }) => (
            <Entry key={failure.key} at={failure.at} now={now} main={<Title task={task} openTask={openTask} />} side={by(task.who, state === "failed" ? undefined : `now: ${lower(stateWords({ state, onYou: false }, task, now))}`)}>
              {failure.why === undefined ? null : <p className="of-lost">{failure.why}</p>}
              <SaidBefore history={history} failure={failure} names={names} />
            </Entry>
          )}
        </Part>
        <Part title="Decided" of={decided}>
          {(one) => <Words key={one.key} said={one} {...shared} />}
        </Part>
        <Part title="Told to teammates" of={told}>
          {(one) => <Words key={one.key} said={one} {...shared} />}
        </Part>
      </div>
      <div className="of-column">
        <Part title="Finished" of={finished} few={10}>
          {({ task, at }) => <Entry key={task.key} at={at} now={now} main={<Title task={task} openTask={openTask} />} side={by(task.who, `${span(at - task.steps[0]!.at)} after it was filed`)} />}
        </Part>
        <Part title="Stopped" of={stopped}>
          {({ task, at }) => <Entry key={task.key} at={at} now={now} main={<Title task={task} openTask={openTask} />} side={by(task.who, stopOf(task, at, names, (id) => tasks.get(id)?.title))} />}
        </Part>
      </div>
    </div>
  );
}

/** As many of the things said before a failure as show. The record can't tell which mattered, so none is picked. */
const CAUSES = 3;
function SaidBefore({ history, failure, names }: { history: Record; failure: Failure; names: Names }) {
  const causes = causesOf(history, failure);
  if (causes.length === 0) return null;
  return (
    <ul className="of-before">
      {causes.slice(0, CAUSES).map((lead) => (
        <li key={lead.said.key}>
          {before(lead, failure.at, names)}: {quoteOf(lead.said)}
        </li>
      ))}
      {causes.length <= CAUSES ? null : <li>And {causes.length - CAUSES} more before that.</li>}
    </ul>
  );
}

function Matches({ found, ...shared }: { found: readonly Found[] } & Shared) {
  const { now, names, openTask } = shared;
  return (
    <Part title="Found" of={found} few={12}>
      {({ key, at, said, question, task }) =>
        said !== undefined ? (
          <Words key={key} said={said} {...shared} />
        ) : question !== undefined ? (
          <Entry key={key} at={at} now={now} main={short(question.prompt)} side={`${names(question.who) ?? "A teammate"} asked, ${question.end === undefined ? "still open" : question.end.loose ? "closed since" : "closed without an answer"}`} />
        ) : (
          <Entry key={key} at={at} now={now} main={<Title task={task!} openTask={openTask} />} side={["Task", names(task!.who), fateOf(task!)].filter(Boolean).join(" · ")} />
        )
      }
    </Part>
  );
}

/** One part of the list: its first few, and a way to the rest. */
function Part<T>({ title, of, few = 5, children }: { title: string; of: readonly T[]; few?: number; children: (one: T) => ReactNode }) {
  const [all, setAll] = useLeft(`history.${title}`, false);
  if (of.length === 0) return null;
  return (
    <Section title={title} count={of.length} rows>
      {(all ? of : of.slice(0, few)).map(children)}
      {of.length <= few ? null : (
        <li>
          <Button look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${of.length - few} more`}
          </Button>
        </li>
      )}
    </Section>
  );
}

function Entry({ at, now, main, side, children }: { at: number; now: number; main: ReactNode; side: string; children?: ReactNode }) {
  return (
    <li className="of-entry">
      <p>
        <strong>{main}</strong>
        <time dateTime={new Date(at).toISOString()}>{when(at, now)}</time>
      </p>
      {side === "" ? null : <p className="of-quiet">{side}</p>}
      {children}
    </li>
  );
}
/** Something said, and the task it was said about. */
function Words({ said, now, names, tasks, openTask }: { said: Said } & Shared) {
  const task = tasks.get(said.task ?? "");
  return (
    <Entry at={said.at} now={now} main={quoteOf(said)} side={contextOf(said, names)}>
      {task === undefined ? null : (
        <p>
          About <Title task={task} openTask={openTask} />
        </p>
      )}
    </Entry>
  );
}
const Title = ({ task, openTask }: { task: Task } & Links) =>
  openTask === undefined ? (
    <>{task.title}</>
  ) : (
    <button type="button" className="of-link" onClick={() => openTask({ sessionId: task.sessionId, taskId: task.id })}>
      {task.title}
    </button>
  );

/** Copies the update, or shows it to copy by hand where the browser doesn't let a page write to the clipboard. */
function CopyUpdate({ text }: { text: () => string }) {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState<string>();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2_500);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => area.current?.select(), [byHand]);
  const copy = async () => {
    const words = text();
    try {
      // Missing on a page served without HTTPS from another machine, which is caught like a refusal.
      await navigator.clipboard.writeText(words);
      setByHand(undefined);
      setCopied(true);
    } catch {
      setByHand(words);
    }
  };
  return (
    <>
      <Button look="primary" onClick={() => void copy()}>
        <span aria-live="polite">{copied ? "Copied" : "Copy as an update"}</span>
      </Button>
      {byHand === undefined ? null : (
        <label className="of-by-hand">
          The browser didn’t allow copying. Copy it from here:
          <textarea ref={area} className="wsp-field" readOnly rows={8} value={byHand} />
        </label>
      )}
    </>
  );
}
