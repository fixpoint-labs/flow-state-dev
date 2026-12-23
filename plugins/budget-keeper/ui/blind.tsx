/** The blind try: one job, two answers with no names on them, your pick, and then what each cost. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { type Books, useKept } from "./api";
import { heldUp } from "./overview";
import { cheaperFor, costAt, heldBack, jobPrices, LONGEST, modelName, percent, pickedSide, sameModel, type ShownTry, spendOf, stateOf, verdictOf } from "./rules";
import { SAMPLE_JOB } from "./sample";
import { Announce, Button, Problem } from "./shared/parts";
import { Words } from "./words";

/** What was opened: a teammate to try a model for, or a try already under way. */
export interface Trying {
  readonly worker: string;
  readonly to?: string;
  readonly id?: string;
}

export function Blind({ books, trying, onClose }: { books: Books; trying: Trying; onClose: () => void }) {
  const [id, setId] = useState(trying.id);
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  const one = books.shown.tries.find((each) => each.id === id);
  const state = one === undefined ? (asked ? "running" : "setup") : stateOf(one, Date.now());
  const name = books.teamOf(trying.worker).name;
  const moved = one !== undefined && sameModel(books.modelOf(one.worker), one.to);
  // What was pressed goes away with each step, and with the switch.
  useEffect(() => {
    title.current?.focus();
  }, [state, moved]);

  const start = (job: string, to: string) => {
    setProblem(undefined);
    setAsked(true);
    const begun = books.start({ worker: trying.worker, name, job, from: books.modelOf(trying.worker), to });
    setId(begun.id);
    void begun.done.then((why) => {
      setProblem(why);
      if (why !== undefined) setAsked(false);
    });
  };
  const again = () => {
    setProblem(undefined);
    setAsked(false);
    setId(undefined);
  };
  const act = async (doing: () => Promise<string | undefined>) => setProblem(await doing());

  const titles = { setup: `Try a cheaper model for ${name}`, running: "Both models are writing", ready: "Which answer is better?", judged: one === undefined || one.pick === null ? "" : verdictLine(one, books), failed: "That try didn't work" } as const;
  return (
    <div className="bk-blind" data-state={state}>
      <Button look="quiet" className="bk-back" onClick={onClose}>
        ← All costs
      </Button>
      <h2 ref={title} tabIndex={-1}>
        {titles[state]}
      </h2>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {state === "setup" ? <Setup books={books} worker={trying.worker} to={trying.to} onStart={start} /> : null}
      {state === "running" ? (
        <>
          <Announce>Both models are writing</Announce>
          {one === undefined ? null : <Job>{one.job}</Job>}
          <div className="bk-answers" aria-hidden>
            {["A", "B"].map((letter) => (
              <div key={letter} className="bk-answer bk-writing">
                <b>{letter}</b>
                <i style={{ width: "92%" }} />
                <i style={{ width: "78%" }} />
                <i style={{ width: "85%" }} />
              </div>
            ))}
          </div>
          <p className="bk-dim">You can leave. The answers will wait here for you.</p>
        </>
      ) : null}
      {one !== undefined && (state === "ready" || state === "judged") ? <Answers one={one} books={books} act={act} onAgain={again} onClose={onClose} /> : null}
      {one !== undefined && state === "failed" ? (
        <>
          <Problem>{one.failed ?? "It was cut off, perhaps by a restart."}</Problem>
          <Job>{one.job}</Job>
          <span className="bk-actions">
            <Button look="primary" onClick={() => start(one.job, one.to)}>
              Try again
            </Button>
            <Button onClick={again}>Change the job</Button>
          </span>
        </>
      ) : null}
    </div>
  );
}

const Job = ({ children }: { children: string }) => (
  <div className="bk-job">
    <span className="bk-dim">The job</span>
    <p>{children}</p>
  </div>
);

function Setup({ books, worker, to, onStart }: { books: Books; worker: string; to?: string; onStart: (job: string, to: string) => void }) {
  const name = books.teamOf(worker).name;
  const from = books.modelOf(worker);
  const usage = books.usage.month.some((one) => one.worker === worker) ? books.usage.month : books.usage.week;
  const cost = spendOf(usage, books.prices).costs.find((one) => one.worker === worker);
  const options = cost === undefined ? [] : cheaperFor(cost, from, books.available, books.prices, books.shown.tries);
  const [model, setModel] = useState(() => to ?? options[0]?.model ?? "");
  const [typed, setTyped] = useKept(books.sample ? "budget-keeper.sample-job" : `budget-keeper.job.${worker}`, "");
  const job = books.sample ? SAMPLE_JOB : typed;
  const jobs = books.tasks
    .filter((task) => task.assignee === worker && task.status === "done")
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    .map((task) => ({ label: task.title, job: (task.goal ?? task.title).slice(0, LONGEST.job) }))
    .filter((one, at, all) => all.findIndex((other) => other.job === one.job) === at)
    .slice(0, 4);
  const offered = jobs.length > 0 ? jobs : books.teamOf(worker).suggestions.slice(0, 3).map((one) => ({ label: one, job: one }));
  const chosen = options.find((one) => sameModel(one.model, model));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (job.trim() !== "" && model !== "") onStart(job, model);
  };
  if (options.length === 0) return <p>None of your team's models would do {name}'s work for much less.</p>;
  return (
    <form className="bk-setup" onSubmit={submit}>
      <p className="bk-dim">One job goes to both models. You get two answers with no names on them and pick the better one. Then you see which was which, and what each cost.</p>
      <div className="bk-models">
        <span>
          <span className="bk-dim">Now</span>
          <b>{modelName(from)}</b>
        </span>
        <span aria-hidden>vs</span>
        <label>
          <span className="bk-dim">Cheaper</span>
          <select className="bk-field" value={model} onChange={(event) => setModel(event.target.value)}>
            {options.map((one) => (
              <option key={one.model} value={one.model}>
                {modelName(one.model)}, up to {percent(one.saves)} less
              </option>
            ))}
          </select>
        </label>
      </div>
      {books.sample ? (
        <Job>{SAMPLE_JOB}</Job>
      ) : (
        <div className="bk-ask">
          <label htmlFor="bk-job">A job {name} really does</label>
          {offered.length === 0 ? null : (
            <div className="bk-chips" role="group" aria-label={jobs.length > 0 ? `Tasks ${name} finished` : `Things ${name} does`}>
              {offered.map((one, at) => (
                <button key={at} type="button" aria-pressed={typed === one.job} onClick={() => setTyped(one.job)}>
                  {one.label}
                </button>
              ))}
            </div>
          )}
          <textarea id="bk-job" className="bk-field" rows={4} maxLength={LONGEST.job} value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Pick one above, or write your own. Paste in any text it needs." />
        </div>
      )}
      <Button type="submit" look="primary" disabled={job.trim() === "" || model === ""}>
        Get both answers
      </Button>
      <p className="bk-dim bk-small">
        {books.sample ? "In the sample, both answers were written beforehand." : `Both follow ${name}'s instructions, without its tools or files. The job runs twice, and that cost is added to your total.`}
        {chosen === undefined || chosen.verdict.judged === 0 ? "" : ` ${heldUp(chosen.verdict)} so far.`}
      </p>
    </form>
  );
}

/** What each model's answer cost on this job, dearer model first. */
const costsOf = (one: ShownTry, books: Books) =>
  (["from", "to"] as const).map((side) => {
    const price = books.prices(one[side])?.price;
    const used = one.used?.[side] ?? null;
    return price === undefined || used === null ? null : costAt(price, used);
  }) as [number | null, number | null];

function verdictLine(one: ShownTry, books: Books): string {
  const picked = pickedSide(one);
  const [dear, cheap] = costsOf(one, books);
  const less = dear !== null && cheap !== null && cheap < dear ? percent(1 - cheap / dear) : null;
  if (picked === "same") return less === null ? "You couldn't tell them apart." : `You couldn't tell, and one costs ${less} less.`;
  if (picked === "to") return less === null ? `You picked ${modelName(one.to)}.` : `You picked the one that costs ${less} less.`;
  return `You picked ${modelName(one.from)}.`;
}

function Answers({ one, books, act, onAgain, onClose }: { one: ShownTry; books: Books; act: (doing: () => Promise<string | undefined>) => Promise<void>; onAgain: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const doing = async (what: () => Promise<string | undefined>) => {
    setBusy(true);
    await act(what);
    setBusy(false);
  };
  const judged = one.pick !== null && one.first !== null;
  const sides = judged ? ([one.first!, one.first === "from" ? "to" : "from"] as const) : null;
  const [dear, cheap] = costsOf(one, books);
  const [dearSaid, cheapSaid] = jobPrices([dear, cheap]);
  const verdict = verdictOf(books.shown.tries, one.worker, one.from, one.to);
  const name = books.teamOf(one.worker).name;
  const on = books.modelOf(one.worker);
  const picked = judged ? pickedSide(one) : null;
  return (
    <>
      <Job>{one.job}</Job>
      <div className="bk-answers">
        {([0, 1] as const).map((at) => {
          const letter = at === 0 ? "A" : "B";
          const side = sides?.[at];
          const mine = one.pick === (at === 0 ? "first" : "second");
          return (
            <article key={at} className="bk-answer" aria-label={side === undefined ? `Answer ${letter}` : `Answer ${letter}, by ${modelName(one[side])}`} data-mine={mine || undefined}>
              <header>
                <b className="bk-letter">{letter}</b>
                {side === undefined ? null : (
                  <span className="bk-reveal" data-cheap={side === "to" || undefined}>
                    <b>{modelName(one[side])}</b>
                    <span className="bk-num">{side === "from" ? dearSaid : cheapSaid}</span>
                  </span>
                )}
                {mine ? <span className="bk-mine">Your pick</span> : null}
              </header>
              <div className="bk-text" tabIndex={0} role="group" aria-label={`Answer ${letter}'s words`}>
                <Words>{one.answers![at]}</Words>
              </div>
              {judged ? null : (
                <Button disabled={busy} onClick={() => void doing(() => books.edit({ do: "pick", id: one.id, pick: at === 0 ? "first" : "second" }))}>
                  {letter} is better
                </Button>
              )}
            </article>
          );
        })}
      </div>
      {!judged ? (
        <Button className="bk-same" disabled={busy} onClick={() => void doing(() => books.edit({ do: "pick", id: one.id, pick: "same" }))}>
          I can't tell
        </Button>
      ) : (
        <div className="bk-verdict">
          <p>
            {dear !== null && cheap !== null && cheap >= dear ? `On this job ${modelName(one.to)} wasn't cheaper: it used more tokens. ` : ""}
            {picked === "from" ? `${verdict.judged > 1 ? `${heldUp(verdict)}. ` : ""}One job isn't much to go on. Try another before you decide.` : `${heldUp(verdict)}.`}
          </p>
          <p className="bk-dim bk-small">“Held up” counts the tries where you picked the cheaper model or couldn't tell. It is your judgement on these jobs, not a test of quality.</p>
          <span className="bk-actions">
            {sameModel(on, one.to) ? (
              <span className="bk-onit" role="status">
                {name} runs on {modelName(one.to)} now.
              </span>
            ) : sameModel(on, one.from) ? (
              <Button look={heldBack(verdict) ? undefined : "primary"} disabled={busy} onClick={() => void doing(() => books.move(one.worker, one.to))}>
                Switch {name} to {modelName(one.to)}
              </Button>
            ) : null}
            {sameModel(on, one.to) ? <Button onClick={onClose}>Done</Button> : books.sample ? null : <Button onClick={onAgain}>Try another job</Button>}
          </span>
        </div>
      )}
    </>
  );
}
