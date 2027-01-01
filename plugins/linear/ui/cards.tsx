/** What every card is drawn with: its frame, one line per issue, and an issue in full. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { errorText, Problem, Screen, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useShown, type Entry, type IssueValue, type Row } from "./api";
import { Markdown } from "./markdown";
import "./linear.css";
import "./cards.css";

export const TYPES = ["started", "unstarted", "backlog", "triage", "completed", "canceled", "duplicate"];
export const PRIORITIES = ["Urgent", "High", "Medium", "Low", "No priority"];
export const isOpen = (row: { type: string }) => !["completed", "canceled", "duplicate"].includes(row.type);

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const thisDay = () => new Date().toLocaleDateString("en-CA");
/** `2026-12-31`, and the day in it, wherever the reader is. */
export const day = (date: string) =>
  new Date(date.length === 10 ? `${date}T12:00:00` : date).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(date.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: "numeric" }) });
/** Whole days from today to `date`, below zero once it has passed. */
export const daysTo = (date: string) => Math.round((Date.parse(date.slice(0, 10)) - Date.parse(thisDay())) / 86_400_000);

/** An address in Linear, or plain text for any other. */
export function InLinear({ url, children }: { url: string | null; children: ReactNode }) {
  return url?.startsWith("https://linear.app/") ? (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}

const Svg = ({ children, size = 14 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const Chevron = ({ open }: { open: boolean }) => (
  <span className="lin-chevron" data-open={open}>
    <Svg>
      <path d="M5 3.5 8.5 7 5 10.5" />
    </Svg>
  </span>
);
export const Again = () => (
  <Svg>
    <path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.3M11.5 1.8v2.4H9.1" />
  </Svg>
);

/** Keeps an issue under Pinned issues in Linear Assistant's panel, or takes it from there. */
export function Pin({ row: { id, title } }: { row: { id: string; title: string } }) {
  const run = useRun("linear");
  const { value, refresh } = useShown();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const on = value?.pins.some((one) => one.id === id) === true;
  const press = async () => {
    setBusy(true);
    setProblem(undefined);
    await run("pin", { id, title, on: !on }).catch((error: unknown) => setProblem(errorText(error)));
    refresh();
    setBusy(false);
  };
  return (
    <>
      <button type="button" className="lin-tool lin-pin" aria-pressed={on} disabled={busy || value === undefined} onClick={() => void press()} aria-label={`Pin ${id}`} title={on ? "Unpin" : "Pin to Linear Assistant's panel"}>
        <Svg>
          <path d="M7 1.6 8.6 5l3.8.5-2.8 2.6.7 3.7L7 10l-3.3 1.8.7-3.7L1.6 5.5 5.4 5z" fill={on ? "currentColor" : "none"} />
        </Svg>
      </button>
      {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
    </>
  );
}

/** A status's kind, drawn: how far along the circle is filled. */
export function StatusMark({ type }: { type: string }) {
  return (
    <span className="lin-mark" data-type={type}>
      <Svg>
        {type === "completed" ? (
          <>
            <circle cx="7" cy="7" r="5.5" fill="currentColor" />
            <path d="M4.6 7.2 6.3 8.8 9.5 5.4" stroke="var(--card)" />
          </>
        ) : (
          <circle cx="7" cy="7" r="5.5" strokeDasharray={type === "backlog" || type === "triage" ? "1.6 2.7" : undefined} />
        )}
        {type === "started" ? <path d="M7 4a3 3 0 0 1 0 6z" fill="currentColor" stroke="none" /> : null}
        {type === "canceled" || type === "duplicate" ? <path d="M5.2 5.2 8.8 8.8M8.8 5.2 5.2 8.8" /> : null}
      </Svg>
    </span>
  );
}
export const Status = ({ status, type }: { status: string; type: string }) => (
  <span className="lin-status" data-type={type}>
    {status}
    <StatusMark type={type} />
  </span>
);

/** Three bars, as many filled as the priority has; an urgent one is a filled mark. */
export function Priority({ priority, words = false }: { priority: string; words?: boolean }) {
  const bars = 4 - PRIORITIES.indexOf(priority);
  return (
    <span className="lin-priority" data-urgent={priority === "Urgent"} {...(words ? {} : { role: "img", "aria-label": priority, title: priority })}>
      <Svg>
        {priority === "Urgent" ? (
          <>
            <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill="currentColor" />
            <path d="M7 4.2v3.2M7 9.8v.01" stroke="var(--card)" />
          </>
        ) : (
          [0, 1, 2].map((bar) => <path key={bar} d={`M${3 + bar * 4} 11V${8.5 - bar * 2.8}`} strokeWidth="2.2" opacity={bar < bars ? 1 : 0.25} />)
        )}
      </Svg>
      {words ? priority : null}
    </span>
  );
}

export const Due = ({ row }: { row: Row }) =>
  row.due === null ? null : (
    <span className="lin-due" data-late={isOpen(row) && daysTo(row.due) < 0}>
      {isOpen(row) && daysTo(row.due) < 0 ? "Was due" : "Due"} {day(row.due)}
    </span>
  );

/** A card's frame: its title, what can be done to it at the end of that line, and when it was read. */
export function Card({ title, count, tools, foot, children }: { title: ReactNode; count?: ReactNode; tools?: ReactNode; foot?: ReactNode; children: ReactNode }) {
  return (
    <Screen accent="iris" className="lin-card">
      <header>
        <h3>{title}</h3>
        {count === undefined ? null : <span className="lin-count">{count}</span>}
        <span className="lin-tools">{tools}</span>
      </header>
      {children}
      {foot === undefined ? null : <footer>{foot}</footer>}
    </Screen>
  );
}

/** What a card shows now: what was read for the conversation, until the reader asks Linear again. */
export function useAgain<T extends { readonly at: number }>(value: T, action: string, input: Record<string, unknown>) {
  const run = useRun("linear");
  const [newer, setNewer] = useState<T>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const again = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      setNewer(await run<T>(action, input));
    } catch (error) {
      setProblem(errorText(error));
    }
    setBusy(false);
  };
  const button = (
    <button type="button" className="lin-tool" data-busy={busy} disabled={busy} onClick={() => void again()} aria-label="Read it from Linear again" title="Read it from Linear again">
      <Again />
    </button>
  );
  const now = newer ?? value;
  const read = new Date(now.at).toLocaleDateString("en-CA") === thisDay() ? clock(now.at) : `${day(new Date(now.at).toISOString())}, ${clock(now.at)}`;
  return { now, button, problem: problem === undefined ? null : <Problem onRetry={() => void again()}>{problem}</Problem>, read: `Read from Linear at ${read}`, busy, again };
}

/** An issue's number and title, with its status at the end. `without` leaves out what its group says. */
export const IssueWords = ({ row, without, note }: { row: Row; without?: string; note?: string }) => (
  <>
    <span className="lin-id">{row.id}</span>
    <span className="lin-title">{row.title}</span>
    <span className="lin-end">
      {note === undefined ? <Due row={row} /> : <span className="lin-due" data-late>{note}</span>}
      {without === "assignee" || row.assignee === null ? null : <span className="lin-who">{row.assignee}</span>}
      {without === "priority" ? null : <Priority priority={row.priority} />}
      {without === "status" ? null : <Status status={row.status} type={row.type} />}
    </span>
  </>
);

/** One issue on one line of a card. It opens to the issue in full, in place. */
export function IssueLine({ row, without, note }: { row: Row; without?: string; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="lin-issue">
      <button type="button" className="lin-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <IssueWords row={row} without={without} note={note} />
        <Chevron open={open} />
      </button>
      {open ? <Details row={row} /> : null}
    </li>
  );
}

/** An issue of a list, read in full once it is opened. */
export function Details({ row: { id } }: { row: Row }) {
  const run = useRun("linear");
  const [asked, setAsked] = useState<{ issue?: IssueValue; problem?: string }>({});
  const ask = useCallback(async () => {
    setAsked({});
    setAsked(await run<IssueValue>("issue", { id }).then((issue) => ({ issue }), (error: unknown) => ({ problem: errorText(error) })));
  }, [run, id]);
  useEffect(() => void ask(), [ask]);
  return (
    <div className="lin-details">
      {asked.issue !== undefined ? <Issue issue={asked.issue} link /> : asked.problem !== undefined ? <Problem onRetry={() => void ask()}>{asked.problem}</Problem> : <p className="lin-soft">Reading {id}…</p>}
    </div>
  );
}

/** The first `most` of `items`, and the rest once asked for. */
export function Few<T>({ items, most, children }: { items: readonly T[]; most: number; children: (item: T, i: number) => ReactNode }) {
  const [all, setAll] = useState(false);
  // One left over takes the room its button would.
  const few = all || items.length <= most + 1 ? items : items.slice(0, most);
  return (
    <>
      <ul className="lin-lines">{few.map(children)}</ul>
      {few.length === items.length ? null : (
        <button type="button" className="lin-more" onClick={() => setAll(true)}>
          Show {items.length - few.length} more
        </button>
      )}
    </>
  );
}

/** `done` of `total` as a bar with its words. */
export function Bar({ parts, label }: { parts: readonly { type: string; count: number }[]; label: string }) {
  return (
    <div className="lin-bar" role="img" aria-label={label}>
      {parts.filter((part) => part.count > 0).map((part, i) => (
        <i key={i} data-type={part.type} style={{ flexGrow: part.count }} />
      ))}
    </div>
  );
}

export function Timeline({ entries, most, issues = false }: { entries: readonly Entry[]; most: number; issues?: boolean }) {
  return (
    <Few items={entries} most={most}>
      {(entry, i) => (
        <li key={i} className="lin-entry">
          <time dateTime={entry.at}>{day(entry.at)}</time>
          <span>
            {issues && entry.issue !== "" ? <span className="lin-id">{entry.issue} </span> : null}
            <b>{entry.actor}</b> {entry.type === "comment" ? <q>{entry.text}</q> : entry.text.charAt(0).toLowerCase() + entry.text.slice(1)}
          </span>
        </li>
      )}
    </Few>
  );
}

function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section>
      <h4>
        {title}
        {note === undefined ? null : <span>{note}</span>}
      </h4>
      {children}
    </section>
  );
}

/** An issue in full: its facts, what it says, and what it hangs together with. */
export function Issue({ issue, link = false }: { issue: IssueValue; link?: boolean }) {
  const [whole, setWhole] = useState(false);
  const long = issue.description.length > 400 || issue.description.split("\n").length > 8;
  const subs = issue.subs.filter((row) => row.type !== "canceled" && row.type !== "duplicate");
  const done = subs.filter((row) => row.type === "completed").length;
  const facts: [string, ReactNode][] = [
    ["Priority", <Priority key="p" priority={issue.priority} words />],
    ["Assignee", issue.assignee ?? "Nobody"],
    ...(issue.due === null ? [] : [["Due", <span key="d" className="lin-due" data-late={isOpen(issue) && daysTo(issue.due) < 0}>{day(issue.due)}</span>] as [string, ReactNode]]),
    ...(issue.project === null ? [] : [["Project", issue.project] as [string, ReactNode]]),
    ...(issue.cycle === null ? [] : [["Cycle", issue.cycle] as [string, ReactNode]]),
    ...(issue.estimate === null ? [] : [["Estimate", issue.estimate] as [string, ReactNode]]),
    ...(issue.labels.length === 0 ? [] : [["Labels", issue.labels.join(", ")] as [string, ReactNode]]),
    ...(issue.parent === null ? [] : [["Part of", `${issue.parent.id} ${issue.parent.title}`] as [string, ReactNode]]),
  ];
  return (
    <div className="lin-full">
      <dl>
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {issue.description.trim() === "" ? null : (
        <div>
          <div className="lin-says" data-cut={long && !whole}>
            <Markdown text={issue.description} />
            {whole && issue.cut ? <p className="lin-soft">The rest is in Linear.</p> : null}
          </div>
          {long ? (
            <button type="button" className="lin-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
              {whole ? "Show less" : "Show all of it"}
            </button>
          ) : null}
        </div>
      )}
      {issue.subs.length === 0 ? null : (
        <Part title="Sub-issues" note={issue.moreSubs ? "the first 50" : `${done} of ${subs.length} done`}>
          <Few items={[...issue.subs].sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type))} most={5}>
            {(row) => <IssueLine key={row.id} row={row} />}
          </Few>
        </Part>
      )}
      {issue.relations.length === 0 ? null : (
        <Part title="Relations">
          <Few items={[...issue.relations].sort((a, b) => Number(a.kind === "Related to") - Number(b.kind === "Related to"))} most={4}>
            {(one) => (
              <li key={`${one.kind}${one.id}`} className="lin-plain">
                <span data-blocks={one.kind === "Blocked by"}>{one.kind}</span> <span className="lin-id">{one.id}</span> {one.title}
              </li>
            )}
          </Few>
        </Part>
      )}
      {issue.pulls.length === 0 ? null : (
        <Part title="Pull requests">
          <Few items={issue.pulls} most={4}>
            {(pull) => (
              <li key={pull.url} className="lin-plain lin-pull">
                {pull.url.startsWith("https://") ? (
                  <a href={pull.url} target="_blank" rel="noreferrer">
                    #{pull.number} {pull.title}
                  </a>
                ) : (
                  `#${pull.number} ${pull.title}`
                )}
                <span>{pull.status}</span>
              </li>
            )}
          </Few>
        </Part>
      )}
      {issue.history.length === 0 ? null : (
        <Part title="Latest">
          <Timeline entries={issue.history} most={3} />
        </Part>
      )}
      {link ? (
        <div className="lin-soft lin-foot">
          <InLinear url={issue.url}>Open {issue.id} in Linear</InLinear>
          <Pin row={issue} />
        </div>
      ) : null}
    </div>
  );
}
