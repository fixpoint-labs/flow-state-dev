/** The tasks that ended: those that failed, and those finished in a period you pick, to read or to copy into an update. */
import { type ReactNode, useEffect, useState } from "react";
import { doneIn, type Ended, type Inbox, type Period, PERIODS, type Question, summaryOf } from "./rules";
import type { Links } from "./shared/page";
import { Button, Problem } from "./shared/parts";

type NameOf = (id: string | null) => string | null;
type RowsProps = { tasks: readonly Ended[]; most: number; nameOf: NameOf; now: number } & Pick<Links, "openTask">;

/** The time for something of today, else the day. */
const whenOf = (at: number, now: number) =>
  new Date(at).toDateString() === new Date(now).toDateString()
    ? new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : new Date(at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

/** The first `most`, and the rest on a press. */
function Rows({ tasks, most, nameOf, now, openTask }: RowsProps) {
  const [all, setAll] = useState(false);
  const shown = all ? tasks : tasks.slice(0, most);
  return (
    <>
      <ul className="op-rows">
        {shown.map((one) => (
          <li key={one.key}>
            <div className="op-row-main">
              {openTask === undefined ? (
                <span className="op-row-title">{one.title}</span>
              ) : (
                <button type="button" className="op-row-title op-link" onClick={() => openTask(one.place)}>
                  {one.title}
                </button>
              )}
              {one.error === null ? null : <span className="op-row-error">{one.error}</span>}
            </div>
            <span className="op-row-by">{nameOf(one.by) ?? ""}</span>
            <time dateTime={new Date(one.at).toISOString()}>{whenOf(one.at, now)}</time>
          </li>
        ))}
      </ul>
      {shown.length === tasks.length ? null : (
        <Button look="quiet" className="op-more" onClick={() => setAll(true)}>
          Show all {tasks.length}
        </Button>
      )}
    </>
  );
}

function Section({ title, count, tools, children }: { title: string; count: number; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="op-section" aria-label={title}>
      <header>
        <h3>
          {title} <span>{count}</span>
        </h3>
        {tools}
      </header>
      {children}
    </section>
  );
}

/** The failed tasks of the last 7 days. Nothing at all when there are none. */
export function Failed({ tasks, ...rest }: Omit<RowsProps, "most">) {
  if (tasks.length === 0) return null;
  return (
    <Section title="Failed" count={tasks.length}>
      <Rows tasks={tasks} most={5} {...rest} />
    </Section>
  );
}

type FinishedProps = { inbox: Inbox; failed: readonly Ended[]; questions: readonly Question[]; nameOf: NameOf; now: number } & Pick<Links, "openTask">;

/** What was finished in the period picked, and a button that copies it with what failed and what waits. */
export function Finished({ inbox, failed, questions, nameOf, now, openTask }: FinishedProps) {
  const [period, setPeriod] = useState<Period>("today");
  const [copied, setCopied] = useState<"yes" | "no">();
  const done = doneIn(inbox, period, now);
  useEffect(() => {
    if (copied !== "yes") return;
    const timer = setTimeout(() => setCopied(undefined), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryOf({ period, done, failed, questions }, nameOf));
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };
  return (
    <Section
      title="Finished"
      count={done.length}
      tools={
        <div className="op-tools">
          <div className="op-periods" role="group" aria-label="Finished when">
            {(Object.keys(PERIODS) as Period[]).map((one) => (
              <button key={one} type="button" aria-pressed={one === period} onClick={() => setPeriod(one)}>
                {PERIODS[one]}
              </button>
            ))}
          </div>
          <Button onClick={() => void copy()}>
            <span aria-live="polite">{copied === "yes" ? "Copied" : "Copy update"}</span>
          </Button>
        </div>
      }
    >
      {copied === "no" ? <Problem>The browser didn’t allow copying. Select the list and copy it by hand.</Problem> : null}
      {done.length === 0 ? <p className="op-hint">Nothing finished {period === "today" ? "yet today" : period === "yesterday" ? "yesterday" : "in the last 7 days"}.</p> : <Rows key={period} tasks={done} most={10} nameOf={nameOf} now={now} openTask={openTask} />}
    </Section>
  );
}
