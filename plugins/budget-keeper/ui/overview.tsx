/** Who costs what: the headline, the bar, the cheaper model worth a try, every teammate, the costliest tasks, the budget and the prices. */
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Books, type Period, startOf, type Task } from "./api";
import type { Trying } from "./blind";
import { cheaperFor, type Cost, headline, heldBack, modelName, money, percent, sameModel, type SourceCost, type Spend, spendOf, stateOf, type Switch, taskCost, tokenCount, tokensOf, TRIES, type Verdict } from "./rules";
import type { Links } from "./shared/page";
import { Button, Problem } from "./shared/parts";

const PERIODS: readonly { readonly id: Period; readonly label: string }[] = [
  { id: "month", label: "This month" },
  { id: "week", label: "7 days" },
];
const SHOWN_TASKS = 5;

export const toolName = (id: string) =>
  id
    .split(/[-_]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
const sourceName = (source: Pick<SourceCost, "id" | "kind">) => (source.kind === "harness" ? toolName(source.id) : modelName(source.id));
export const heldUp = ({ judged, held }: Verdict): string => (judged === 0 ? "Not compared yet" : `As good or better in ${held} of ${judged} blind ${judged === 1 ? "comparison" : "comparisons"}`);

export function Overview({ books, openTask, onTry, onSample, back }: { books: Books; openTask?: Links["openTask"]; onTry: (trying: Trying) => void; onSample?: () => void; back: boolean }) {
  const { shown, prices, usage } = books;
  const [period, setPeriod] = useState<Period>(() => (usage.month.length === 0 ? "week" : "month"));
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const spend = useMemo(() => spendOf(usage[period], prices), [usage, period, prices]);
  const nameOf = (worker: string) => (worker === TRIES ? "Blind comparisons" : books.teamOf(worker).name);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (back) title.current?.focus();
  }, []);
  const act: Act = async (what, doing) => {
    setBusy(what);
    const why = await doing();
    setProblem(why);
    setBusy(undefined);
    return why === undefined;
  };

  // The button goes away with the switch, so the keyboard goes on from the headline.
  const undo = async (doing: () => Promise<string | undefined>) => {
    if (await act("back", doing)) title.current?.focus();
  };

  const options = new Map(
    spend.costs.filter((cost) => cost.worker !== TRIES && !cost.gone).map((cost) => [cost.worker, cheaperFor(cost, books.modelOf(cost.worker), books.available, prices, shown.tries)]),
  );
  // The one move worth pointing at: what would save the most and your picks don't speak against.
  const best = [...options].flatMap(([worker, found]) => (found[0] === undefined || heldBack(found[0].verdict) ? [] : [{ worker, ...found[0] }])).sort((a, b) => b.usd - a.usd)[0];
  const now = Date.now();
  const last = shown.tries.at(-1);
  const open = shown.tries.findLast((one) => ["ready", "running"].includes(stateOf(one, now))) ?? (last !== undefined && stateOf(last, now) === "failed" ? last : undefined);
  const openState = open === undefined ? undefined : stateOf(open, now);
  const moved = shown.switches.filter((one) => books.here(one.worker) && sameModel(books.modelOf(one.worker), one.to));
  const none = period === "month" ? "Nothing yet this month" : "Nothing in the last 7 days";

  return (
    <div className="bk-overview">
      <header className="bk-head">
        <div role="group" aria-label="Period" className="bk-tabs">
          {PERIODS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}>
              {label}
            </button>
          ))}
        </div>
        <h2 ref={title} tabIndex={-1}>{spend.costs.length === 0 ? none : `${headline(spend, nameOf)}.`}</h2>
        <Total spend={spend} period={period} />
      </header>
      <Bar books={books} spend={spend} nameOf={nameOf} />
      {problem === undefined ? null : <Problem>{problem}</Problem>}

      {moved.length === 0 ? null : <Moved books={books} moved={moved} nameOf={nameOf} undo={undo} busy={busy !== undefined} />}

      {open !== undefined ? (
        <section className="bk-offer" aria-label="Blind comparison">
          <p>
            <strong>{openState === "ready" ? `Two answers for ${open.name} are ready.` : openState === "running" ? `Two models are on ${open.name}'s job.` : `The comparison for ${open.name} didn't work.`}</strong>{" "}
            <span className="bk-dim">{openState === "ready" ? "Which one is better?" : openState === "running" ? "It goes on if you leave." : ""}</span>
          </p>
          <span className="bk-actions">
            {openState === "failed" ? (
              <Button disabled={busy !== undefined} onClick={() => void act("drop", () => books.edit({ do: "drop", id: open.id }))}>
                Dismiss
              </Button>
            ) : null}
            <Button look="primary" onClick={() => onTry({ worker: open.worker, id: open.id, period })}>
              {openState === "ready" ? "Judge them" : openState === "running" ? "Watch" : "See why"}
            </Button>
          </span>
        </section>
      ) : best !== undefined ? (
        <section className="bk-offer" data-quiet={moved.length > 0 || undefined} aria-label="A cheaper model">
          <div>
            <p>
              <strong>
                {nameOf(best.worker)} could cost up to {percent(best.ofAll)} less on {modelName(best.model)}.
              </strong>
            </p>
            <p className="bk-dim">
              About {money(best.usd)} off {period === "month" ? "this month" : "these 7 days"}. {best.verdict.judged === 0 ? "See if you can tell the difference first." : `${heldUp(best.verdict)}.`}
            </p>
          </div>
          <span className="bk-actions">
            {best.verdict.judged === 0 ? null : (
              <Button look="primary" disabled={busy !== undefined} onClick={() => void act("move", () => books.move(best.worker, best.model))}>
                Switch
              </Button>
            )}
            <Button look={best.verdict.judged === 0 && moved.length === 0 ? "primary" : undefined} onClick={() => onTry({ worker: best.worker, to: best.model, period })}>
              {best.verdict.judged === 0 ? "Compare them blind" : "Compare another job"}
            </Button>
          </span>
        </section>
      ) : (
        <NoOffer books={books} spend={spend} onSample={onSample} />
      )}

      {period === "month" ? <Budget books={books} usd={spend.usd} act={act} busy={busy !== undefined} /> : null}

      {spend.costs.length === 0 ? null : (
        <section>
          <h3>Where it went</h3>
          <ul className="bk-costs">
            {spend.costs.map((cost) => (
              <CostEntry key={cost.worker} cost={cost} name={nameOf(cost.worker)} books={books} options={options.get(cost.worker) ?? []} onTry={onTry} period={period} byTokens={spend.usd === null} />
            ))}
          </ul>
        </section>
      )}
      <Tasks books={books} period={period} spend={spend} openTask={books.sample ? undefined : openTask} />
      <PriceList books={books} act={act} busy={busy} />
    </div>
  );
}

function Total({ spend, period }: { spend: Spend; period: Period }) {
  const when = period === "month" ? "this month" : "in 7 days";
  if (spend.costs.length === 0) return <p className="bk-dim">Costs show up here as your teammates work.</p>;
  const left = spend.unpriced.map((id) => (id.includes("/") ? modelName(id) : toolName(id)));
  return (
    <p className="bk-dim">
      {spend.usd === null ? (
        <>
          <b className="bk-num">{tokenCount(spend.tokens)}</b> tokens {when}. No price is known for {left.join(", ")}.
        </>
      ) : (
        <>
          About <b className="bk-num">{money(spend.usd)}</b> {when}, at list prices.{left.length === 0 ? "" : ` Not counting ${left.join(", ")}: no price known.`}
        </>
      )}
    </p>
  );
}

const colorOf = (books: Books, worker: string) => (worker === TRIES ? "mint" : books.teamOf(worker).color);
const tile = (color: string) => ({ "--bk-tile": `var(--team-${color}-tile, var(--team-slate-tile))` }) as React.CSSProperties;

function Bar({ books, spend, nameOf }: { books: Books; spend: Spend; nameOf: (worker: string) => string }) {
  const parts = spend.costs.filter((cost) => cost.share !== null && cost.share > 0);
  if (parts.length === 0) return null;
  return (
    <div className="bk-bar" role="img" aria-label={parts.map((cost) => `${nameOf(cost.worker)} ${cost.part}`).join(", ")}>
      {parts.map((cost, at) => (
        <span key={cost.worker} style={{ ...tile(colorOf(books, cost.worker)), flexGrow: cost.share! * 1000 }} data-first={at === 0 || undefined}>
          {cost.share! > 0.08 ? (
            <span>
              {cost.share! > 0.14 ? <span className="bk-barname">{nameOf(cost.worker)}</span> : null}
              <span>{cost.part}</span>
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}

/** Every teammate switched from here, and the way back for each and for all: removing the plugin leaves them as they are. */
function Moved({ books, moved, nameOf, undo, busy }: { books: Books; moved: readonly Switch[]; nameOf: (worker: string) => string; undo: (doing: () => Promise<string | undefined>) => Promise<void>; busy: boolean }) {
  const backAll = async () => {
    let problem: string | undefined;
    // One that fails doesn't keep the others from going back.
    for (const { worker } of moved) problem = (await books.moveBack(worker)) ?? problem;
    return problem;
  };
  return (
    <section className="bk-offer bk-moved" aria-label="Teammates you switched">
      <ul>
        {moved.map(({ worker, from, to }) => (
          <li key={worker}>
            <span>
              <strong>
                {nameOf(worker)} now runs on {modelName(to)}.
              </strong>{" "}
              <span className="bk-dim">It ran on {modelName(from)} before.</span>
            </span>
            <Button aria-label={`Switch ${nameOf(worker)} back to ${modelName(from)}`} disabled={busy} onClick={() => void undo(() => books.moveBack(worker))}>
              Switch back
            </Button>
          </li>
        ))}
      </ul>
      <p className="bk-dim">Removing Budget Keeper doesn't undo {moved.length === 1 ? "this" : "these"}. Switch back first if you want to.</p>
      {moved.length < 2 ? null : (
        <Button disabled={busy} onClick={() => void undo(backAll)}>
          Switch all back
        </Button>
      )}
    </section>
  );
}

/** Nothing to point at: why, and the way to change it. */
function NoOffer({ books, spend, onSample }: { books: Books; spend: Spend; onSample?: () => void }) {
  if (spend.costs.length === 0) return null;
  const only = books.available.length < 2;
  return (
    <section className="bk-offer" data-quiet aria-label="A cheaper model">
      <p className="bk-dim">
        {only ? (
          <>Your team has one model to run on, so there is nothing cheaper to compare. Add one in Settings, under “Models a teammate can be given”.</>
        ) : (
          <>None of your team's other models would do this work for much less.</>
        )}
      </p>
      {onSample === undefined ? null : <Button onClick={onSample}>See a sample</Button>}
    </section>
  );
}

function CostEntry({ cost, name, books, options, onTry, period, byTokens }: { cost: Cost; name: string; books: Books; options: ReturnType<typeof cheaperFor>; onTry: (trying: Trying) => void; period: Period; byTokens: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tries = cost.worker === TRIES;
  const runs = cost.sources.some((source) => source.kind === "model");
  const under = tries ? "What comparing models used" : cost.gone ? "Not on your team any more" : runs ? <><span className="bk-wide">Runs on </span>{modelName(books.modelOf(cost.worker))}</> : `Ran on ${cost.sources.map(sourceName).join(", ")}`;
  return (
    <li>
      <button type="button" className="bk-cost" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} style={tile(colorOf(books, cost.worker))}>
        <span className="bk-tile" aria-hidden>
          {name.charAt(0)}
        </span>
        <span className="bk-who">
          <span>{name}</span>
          <span className="bk-dim">{under}</span>
        </span>
        <span className="bk-share bk-num">{cost.part}</span>
        <span className="bk-usd bk-num">{byTokens || cost.usd === null ? <>{tokenCount(tokensOf(cost))}<small> tokens</small></> : money(cost.usd)}</span>
        <Chevron />
      </button>
      {open ? (
        <div id={id} className="bk-inside">
          <table>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Read</th>
                <th scope="col">Written</th>
                <th scope="col">Cost</th>
              </tr>
            </thead>
            <tbody>
              {cost.sources.map((source) => (
                <tr key={`${source.id} ${source.billing}`}>
                  <th scope="row">
                    {sourceName(source)}
                    {source.billing === "subscription" ? <span className="bk-dim"> on your subscription</span> : null}
                  </th>
                  <td>{source.silent ? "not reported" : tokenCount(source.input)}</td>
                  <td>{source.silent ? "" : tokenCount(source.output)}</td>
                  <td>{source.usd === null ? (source.billing === "subscription" ? "in your plan" : "no price") : money(source.usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {options.length === 0 ? null : (
            <ul className="bk-options" aria-label={`Cheaper models for ${name}`}>
              {options.slice(0, 4).map((one) => (
                <li key={one.model}>
                  <span>
                    {modelName(one.model)} <span className="bk-dim">{percent(one.saves)} cheaper · {heldUp(one.verdict)}</span>
                  </span>
                  <Button onClick={() => onTry({ worker: cost.worker, to: one.model, period })} aria-label={`Compare ${modelName(one.model)} blind for ${name}`}>
                    Compare blind
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </li>
  );
}

const Chevron = () => (
  <svg className="bk-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function Tasks({ books, period, spend, openTask }: { books: Books; period: Period; spend: Spend; openTask?: Links["openTask"] }) {
  const since = startOf(period, Date.now());
  // Every model this teammate is known to have run on, so a move to a cheaper one doesn't rewrite what an earlier task cost.
  const ranOn = (worker: string) => [...books.usage.month, ...books.usage.week].filter((one) => one.worker === worker).flatMap((one) => one.bySource.filter((source) => source.kind === "model").map((source) => source.source));
  // A task that ran inside the period can't have cost more than its teammate did.
  const capped = (task: Task, cost: ReturnType<typeof taskCost>) => {
    const whole = spend.costs.find((one) => one.worker === task.assignee);
    if (cost === null || cost.how !== "up to" || whole === undefined || whole.usd === null || whole.sources.some((source) => source.usd === null) || (task.startedAt ?? 0) < since) return cost;
    return { ...cost, usd: Math.min(cost.usd, whole.usd) };
  };
  const rows = books.tasks
    .filter((task) => task.spend !== null && (task.spend.inputTokens ?? 0) + (task.spend.outputTokens ?? 0) > 0 && (task.completedAt ?? task.updatedAt ?? 0) >= since)
    .map((task) => ({ task, tokens: (task.spend!.inputTokens ?? 0) + (task.spend!.outputTokens ?? 0), cost: capped(task, taskCost(task.spend!, [books.teamModel, ...(task.assignee === null ? [] : [books.modelOf(task.assignee), ...ranOn(task.assignee)])], books.prices)) }))
    .sort((a, b) => (b.cost?.usd ?? -1) - (a.cost?.usd ?? -1) || b.tokens - a.tokens)
    .slice(0, SHOWN_TASKS);
  if (rows.length === 0) return null;
  const what = (task: Task) => (openTask === undefined ? <span>{task.title}</span> : <button type="button" className="bk-link" onClick={() => openTask({ sessionId: task.ownerSessionId, taskId: task.id })}>{task.title}</button>);
  return (
    <section>
      <h3>Costliest tasks</h3>
      <ol className="bk-tasks">
        {rows.map(({ task, tokens, cost }) => (
          <li key={`${task.ownerSessionId} ${task.id}`}>
            <span className="bk-who">
              {what(task)}
              {task.assignee === null ? null : <span className="bk-dim">{books.teamOf(task.assignee).name}</span>}
            </span>
            <span className="bk-num">
              {cost === null ? (
                <>
                  {tokenCount(tokens)}
                  <small> tokens</small>
                </>
              ) : (
                <>
                  {cost.how === "reported" ? null : <small>{cost.how} </small>}
                  {money(cost.usd)}
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
      <p className="bk-dim bk-small">Already counted above.</p>
    </section>
  );
}

type Act = (what: string, doing: () => Promise<string | undefined>) => Promise<boolean>;

function Budget({ books, usd, act, busy }: { books: Books; usd: number | null; act: Act; busy: boolean }) {
  const { budget } = books.shown;
  const [typing, setTyping] = useState<string>();
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setTyping(undefined);
    requestAnimationFrame(() => opener.current?.focus());
  };
  if (typing !== undefined) {
    const save = (event: FormEvent) => {
      event.preventDefault();
      const typed = typing.trim().replace(/^\$/, "").replace(/,/g, "");
      void act("budget", () => books.edit({ do: "budget", usd: typed === "" ? null : Number(typed) })).then((made) => made && close());
    };
    return (
      <form className="bk-budget" onSubmit={save}>
        <label className="bk-inline">
          Monthly budget, $
          <input className="bk-field" inputMode="decimal" autoFocus value={typing} onChange={(event) => setTyping(event.target.value)} placeholder="20" />
        </label>
        <Button type="submit" disabled={busy || Number.isNaN(Number(typing.trim().replace(/^\$/, "").replace(/,/g, "")))}>
          Save
        </Button>
        <Button look="quiet" onClick={close}>
          Cancel
        </Button>
        <p className="bk-dim bk-small">You'll see it here and in the sidebar when you go over. Nobody is stopped. Leave it empty for no budget.</p>
      </form>
    );
  }
  if (budget === null) {
    return (
      <Button ref={opener} look="quiet" className="bk-setbudget" onClick={() => setTyping("")}>
        Set a monthly budget
      </Button>
    );
  }
  const change = (
    <Button ref={opener} look="quiet" className="bk-end" aria-label="Change the monthly budget" onClick={() => setTyping(String(budget))}>
      Change
    </Button>
  );
  if (usd === null) {
    return (
      <div className="bk-budget">
        <span className="bk-grow">Your {money(budget)} budget can't be compared: nothing you used has a known price.</span>
        {change}
      </div>
    );
  }
  const spent = usd;
  const over = spent > budget;
  return (
    <div className="bk-budget" data-over={over || undefined}>
      <span className="bk-meter" role="meter" aria-label="Monthly budget" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={Math.min(spent, budget)} aria-valuetext={`${money(spent)} of ${money(budget)}`}>
        <i style={{ width: `${Math.min(100, (spent / budget) * 100)}%` }} />
      </span>
      <span>
        {over ? (
          <b>{money(spent - budget)} over your {money(budget)} budget</b>
        ) : (
          <>
            {money(budget - spent)} left of your {money(budget)} budget
          </>
        )}
      </span>
      {change}
    </div>
  );
}

function PriceList({ books, act, busy }: { books: Books; act: Act; busy: string | undefined }) {
  const { list, prices, usage } = books;
  const used = [...new Set([...usage.month, ...usage.week].flatMap((one) => one.bySource.filter((source) => source.kind === "model").map((source) => source.source)))].sort();
  return (
    <details className="bk-prices">
      <summary>
        <Chevron />
        Prices from {new Date(`${list.on}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" })}
      </summary>
      <p className="bk-dim">
        Costs are tokens times these prices, for a million tokens, from the AI Gateway's public list. Your bill can differ: repeated text is often cheaper to read. A saving assumes replies stay as long. Days are counted in UTC.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col">Read</th>
            <th scope="col">Written</th>
            <th scope="col">
              <span className="bk-hidden">Change</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {used.map((model) => (
            <PriceEntry key={model} model={model} found={prices(model)} books={books} act={act} busy={busy !== undefined} />
          ))}
        </tbody>
      </table>
      {books.sample ? null : (
        <Button disabled={busy !== undefined} onClick={() => void act("prices", books.refreshPrices)}>
          {busy === "prices" ? "Getting prices" : "Get today's prices"}
        </Button>
      )}
    </details>
  );
}

const listPrice = (usd: number) => `$${usd.toFixed(Math.max(2, (String(usd).split(".")[1] ?? "").length))}`;

function PriceEntry({ model, found, books, act, busy }: { model: string; found: ReturnType<Books["prices"]>; books: Books; act: Act; busy: boolean }) {
  const [typed, setTyped] = useState<readonly [string, string]>();
  const name = modelName(model);
  if (typed === undefined) {
    return (
      <tr>
        <th scope="row">
          {name}
          {found?.own ? <span className="bk-dim"> your price</span> : null}
        </th>
        <td>{found === null ? "not known" : listPrice(found.price[0])}</td>
        <td>{found === null ? "" : listPrice(found.price[1])}</td>
        <td>
          <Button look="quiet" aria-label={`${found === null ? "Set" : "Change"} the price of ${name}`} onClick={() => setTyped(found === null ? ["", ""] : [String(found.price[0]), String(found.price[1])])}>
            {found === null ? "Set" : "Change"}
          </Button>
        </td>
      </tr>
    );
  }
  const price = [Number(typed[0]), Number(typed[1])] as const;
  const good = typed.every((one) => one.trim() !== "") && price.every((one) => Number.isFinite(one) && one >= 0);
  const save = () => void act("price", () => books.edit({ do: "price", model, price })).then((made) => made && setTyped(undefined));
  const field = (at: 0 | 1, label: string) => (
    <input
      className="bk-field"
      inputMode="decimal"
      autoFocus={at === 0}
      aria-label={`${label} with ${name}, dollars for a million tokens`}
      value={typed[at]}
      onChange={(event) => setTyped(at === 0 ? [event.target.value, typed[1]] : [typed[0], event.target.value])}
      onKeyDown={(event) => event.key === "Enter" && good && !busy && save()}
    />
  );
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{field(0, "Reading")}</td>
      <td>{field(1, "Writing")}</td>
      <td className="bk-actions">
        <Button disabled={!good || busy} onClick={save}>
          Save
        </Button>
        {found?.own ? (
          <Button look="quiet" disabled={busy} onClick={() => void act("price", () => books.edit({ do: "price", model, price: null })).then(() => setTyped(undefined))}>
            Use the list
          </Button>
        ) : (
          <Button look="quiet" onClick={() => setTyped(undefined)}>
            Cancel
          </Button>
        )}
      </td>
    </tr>
  );
}
