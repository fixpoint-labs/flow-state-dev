/** Who costs what: the total, the budget, every teammate, the cheaper models each could run on, the costliest tasks and the prices. */
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Books, type Period, startOf, type Task, type Trying } from "./api";
import { cheaperFor, type Cheaper, comparable, type Cost, csvOf, headline, heldBack, heldUp, inForce, modelName, money, monthEnd, percent, pickedSide, type ShownTry, type SourceCost, type Spend, spendOf, stateOf, type Switch, taskCost, tokenCount, tokensOf, TRIES } from "./rules";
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

export function Overview({ books, openTask, onTry, onSample, back }: { books: Books; openTask?: Links["openTask"]; onTry: (trying: Trying) => void; onSample?: () => void; back: boolean }) {
  const { shown, prices, usage } = books;
  const [period, setPeriod] = useState<Period>(() => (usage.month.length === 0 ? "week" : "month"));
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const spend = useMemo(() => spendOf(usage[period], prices), [usage, period, prices]);
  const nameOf = (worker: string) => (worker === TRIES ? "Comparing models" : books.teamOf(worker).name);
  const title = useRef<HTMLHeadingElement>(null);
  // Coming back from a comparison removes the button that was pressed, so the keyboard goes on from the headline.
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
  // The best option of each teammate your picks don't speak against, largest saving first.
  const offers = [...options].flatMap(([worker, found]) => (found[0] === undefined || heldBack(found[0].verdict) ? [] : [{ worker, ...found[0] }])).sort((a, b) => b.usd - a.usd);
  const now = Date.now();
  const last = shown.tries.at(-1);
  const open = shown.tries.findLast((one) => ["ready", "running"].includes(stateOf(one, now))) ?? (last !== undefined && stateOf(last, now) === "failed" ? last : undefined);
  const openState = open === undefined ? undefined : stateOf(open, now);
  const moved = shown.switches.filter((one) => books.here(one.worker) && inForce(one, books.modelOf(one.worker)));
  const none = period === "month" ? "Nothing yet this month" : "Nothing in the last 7 days";

  const download = () =>
    save(`team-costs-${period === "month" ? "month" : "7-days"}`, [
      ["Teammate", "Model or tool", "Tokens read", "Tokens written", "Cost in USD"],
      ...spend.costs.flatMap((cost) => cost.sources.map((source) => [nameOf(cost.worker), source.id, source.silent ? null : source.input, source.silent ? null : source.output, source.usd])),
    ]);

  return (
    <div className="bk-overview">
      <header className="bk-head">
        <div className="bk-toolbar">
          <div role="group" aria-label="Period" className="bk-tabs">
            {PERIODS.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}>
                {label}
              </button>
            ))}
          </div>
          {books.sample || spend.costs.length === 0 ? null : (
            <Button look="quiet" className="bk-end" onClick={download}>
              Download CSV
            </Button>
          )}
        </div>
        <h2 ref={title} tabIndex={-1}>
          {spend.costs.length === 0 ? none : `${spend.usd === null ? `${tokenCount(spend.tokens)} tokens` : money(spend.usd)} ${period === "month" ? "this month" : "in the last 7 days"}`}
        </h2>
        <Total spend={spend} period={period} nameOf={nameOf} />
      </header>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {period === "month" ? <Budget books={books} usd={spend.usd} act={act} busy={busy !== undefined} /> : null}

      {open === undefined ? null : (
        <section className="bk-panel" aria-label="Comparison">
          <p>
            <strong>{openState === "ready" ? `The comparison for ${open.name} is ready.` : openState === "running" ? `Two models are working on a job for ${open.name}.` : `The comparison for ${open.name} didn't work.`}</strong>{" "}
            <span className="bk-dim">{openState === "ready" ? "Pick the better answer." : openState === "running" ? "It goes on if you leave." : ""}</span>
          </p>
          <span className="bk-actions">
            {openState === "failed" ? (
              <Button disabled={busy !== undefined} onClick={() => void act("drop", () => books.edit({ do: "drop", id: open.id }))}>
                Dismiss
              </Button>
            ) : null}
            <Button look="primary" onClick={() => onTry({ worker: open.worker, id: open.id, period })}>
              {openState === "ready" ? "Review answers" : openState === "running" ? "Open" : "See why"}
            </Button>
          </span>
        </section>
      )}
      {moved.length === 0 ? null : <Moved books={books} moved={moved} nameOf={nameOf} undo={undo} busy={busy !== undefined} />}

      <div className="bk-split">
        <div className="bk-side">
      {spend.costs.length === 0 ? null : (
        <section>
          <h3>By teammate</h3>
          <div className="bk-cost bk-columns" aria-hidden>
            <span>Teammate</span>
            <span className="bk-wide">Tokens</span>
            <span>Share</span>
            <span>Cost</span>
            <span />
          </div>
          <ul className="bk-costs">
            {spend.costs.map((cost) => (
              <CostEntry key={cost.worker} cost={cost} name={nameOf(cost.worker)} books={books} options={options.get(cost.worker) ?? []} onTry={onTry} period={period} />
            ))}
          </ul>
        </section>
      )}
      {spend.costs.length === 0 ? null : offers.length === 0 ? (
        <NoOffer books={books} onSample={onSample} />
      ) : (
        <Offers books={books} offers={offers} nameOf={nameOf} period={period} onTry={onTry} act={act} busy={busy !== undefined} lead={open === undefined} />
      )}
        </div>
        <div className="bk-side">
          <Tasks books={books} period={period} openTask={books.sample ? undefined : openTask} />
          <Judged books={books} nameOf={nameOf} onOpen={(one) => onTry({ worker: one.worker, id: one.id, period })} />
          <PriceList books={books} act={act} busy={busy} />
        </div>
      </div>
    </div>
  );
}

/** Hand the browser a CSV file. */
function save(name: string, rows: Parameters<typeof csvOf>[0]) {
  // A spreadsheet reads the file as UTF-8 only when it starts with this mark.
  const url = URL.createObjectURL(new Blob(["\uFEFF", csvOf(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Total({ spend, period, nameOf }: { spend: Spend; period: Period; nameOf: (worker: string) => string }) {
  if (spend.costs.length === 0) return <p className="bk-dim">Costs show up here as your teammates work.</p>;
  const left = spend.unpriced.map((id) => (id.includes("/") ? modelName(id) : toolName(id)));
  const end = period === "month" && spend.usd !== null ? monthEnd(spend.usd, Date.now()) : null;
  return (
    <p className="bk-dim">
      <b>{headline(spend, nameOf)}.</b>
      {end === null ? "" : ` At this pace the month comes to about ${money(end < 10 ? end : Math.round(end))}.`}
      {spend.usd === null ? ` No price is known for ${left.join(", ")}.` : ` Estimated from list prices.${left.length === 0 ? "" : ` Not counting ${left.join(", ")}: no price known.`}`}
    </p>
  );
}

type Offer = Cheaper & { readonly worker: string };
/** Each teammate's cheapest option, what it would save, and what your own comparisons said. */
function Offers({ books, offers, nameOf, period, onTry, act, busy, lead }: { books: Books; offers: readonly Offer[]; nameOf: (worker: string) => string; period: Period; onTry: (trying: Trying) => void; act: Act; busy: boolean; lead: boolean }) {
  return (
    <section aria-label="Cheaper models">
      <h3>Cheaper models</h3>
      <p className="bk-dim bk-small">What the same work would have cost. Compare puts one job to both models, so you can judge the answers before you switch.</p>
      <ul className="bk-offers">
        {offers.map((one, at) => {
          const from = books.modelOf(one.worker);
          const can = comparable(books.list, from, one.model);
          return (
            <li key={one.worker}>
              <span className="bk-grow">
                <strong>
                  {nameOf(one.worker)} on {modelName(one.model)}
                </strong>
                <span className="bk-dim">
                  About {money(one.usd)} less {period === "month" ? "this month" : "in 7 days"} than on {modelName(from)}. {can || one.verdict.judged > 0 ? `${heldUp(one.verdict)}.` : "Too costly to compare here."}
                </span>
              </span>
              <span className="bk-actions">
                {can ? (
                  <Button look={lead && at === 0 && one.verdict.judged === 0 ? "primary" : undefined} aria-label={`Compare ${modelName(one.model)} for ${nameOf(one.worker)}`} onClick={() => onTry({ worker: one.worker, to: one.model, period })}>
                    Compare
                  </Button>
                ) : null}
                <Button aria-label={`Switch ${nameOf(one.worker)} to ${modelName(one.model)}`} disabled={busy} onClick={() => void act("move", () => books.move(one.worker, one.model))}>
                  Switch
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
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
    <section className="bk-panel bk-moved" aria-label="Teammates you switched">
      <ul>
        {moved.map(({ worker, from }) => (
          <li key={worker}>
            <span>
              <strong>
                {nameOf(worker)} now runs on {modelName(books.modelOf(worker))}.
              </strong>{" "}
              <span className="bk-dim">It ran on {modelName(from)} before.</span>
            </span>
            <Button aria-label={`Switch back ${nameOf(worker)} to ${modelName(from)}`} disabled={busy} onClick={() => void undo(() => books.moveBack(worker))}>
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
function NoOffer({ books, onSample }: { books: Books; onSample?: () => void }) {
  const only = books.available.length < 2;
  return (
    <section className="bk-panel" aria-label="Cheaper models">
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

function CostEntry({ cost, name, books, options, onTry, period }: { cost: Cost; name: string; books: Books; options: ReturnType<typeof cheaperFor>; onTry: (trying: Trying) => void; period: Period }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tries = cost.worker === TRIES;
  const runs = cost.sources.some((source) => source.kind === "model");
  const under = tries ? "Jobs you ran on two models" : cost.gone ? "Not on your team any more" : runs ? <><span className="bk-wide">Runs on </span>{modelName(books.modelOf(cost.worker))}</> : `Ran on ${cost.sources.map(sourceName).join(", ")}`;
  return (
    <li>
      <button type="button" className="bk-cost" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="bk-who">
          <span>{name}</span>
          <span className="bk-dim">{under}</span>
        </span>
        <span className="bk-num bk-wide">
          {tokenCount(tokensOf(cost))}
          <span className="bk-hidden"> tokens,</span>
        </span>
        <span className="bk-share bk-num">
          <i aria-hidden>
            <i style={{ width: `${(cost.share ?? 0) * 100}%` }} />
          </i>
          {cost.part}
        </span>
        <span className="bk-usd bk-num">{cost.usd === null ? <small>no price</small> : money(cost.usd)}</span>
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
                  {comparable(books.list, books.modelOf(cost.worker), one.model) ? (
                    <Button onClick={() => onTry({ worker: cost.worker, to: one.model, period })} aria-label={`Compare ${modelName(one.model)} for ${name}`}>
                      Compare
                    </Button>
                  ) : null}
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

function Tasks({ books, period, openTask }: { books: Books; period: Period; openTask?: Links["openTask"] }) {
  const since = startOf(period, Date.now());
  // Every model this teammate is known to have run on, so a move to a cheaper one doesn't rewrite what an earlier task cost.
  const ranOn = (worker: string) => [...books.usage.month, ...books.usage.week].filter((one) => one.worker === worker).flatMap((one) => one.bySource.filter((source) => source.kind === "model").map((source) => source.source));
  const rows = books.tasks
    .filter((task) => task.spend !== null && (task.spend.inputTokens ?? 0) + (task.spend.outputTokens ?? 0) > 0 && (task.completedAt ?? task.updatedAt ?? 0) >= since)
    .map((task) => ({ task, tokens: (task.spend!.inputTokens ?? 0) + (task.spend!.outputTokens ?? 0), cost: taskCost(task.spend!, [books.teamModel, ...(task.assignee === null ? [] : [books.modelOf(task.assignee), ...ranOn(task.assignee)])], books.prices) }))
    .sort((a, b) => (b.cost?.usd ?? -1) - (a.cost?.usd ?? -1) || b.tokens - a.tokens);
  if (rows.length === 0) return null;
  const download = () =>
    save(`task-costs-${period === "month" ? "month" : "7-days"}`, [
      ["Task", "Teammate", "Tokens", "Cost in USD", "Estimate"],
      ...rows.map(({ task, tokens, cost }) => [task.title, task.assignee === null ? null : books.teamOf(task.assignee).name, tokens, cost?.usd ?? null, cost?.how ?? "no price"]),
    ]);
  const what = (task: Task) => (openTask === undefined ? <span>{task.title}</span> : <button type="button" className="bk-link" onClick={() => openTask({ sessionId: task.ownerSessionId, taskId: task.id })}>{task.title}</button>);
  return (
    <section>
      <div className="bk-toolbar">
        <h3>Costliest tasks</h3>
        {books.sample ? null : (
          <Button look="quiet" className="bk-end" aria-label="Download CSV of all tasks" onClick={download}>
            Download CSV
          </Button>
        )}
      </div>
      <ol className="bk-tasks">
        {rows.slice(0, SHOWN_TASKS).map(({ task, tokens, cost }) => (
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
      <p className="bk-dim bk-small">Already counted in the total.{rows.some(({ cost }) => cost?.how === "up to") ? " A task that several models may have worked on shows the most it can have cost." : ""}</p>
    </section>
  );
}

/** The comparisons you have judged, newest first. Each opens again with both answers. */
function Judged({ books, nameOf, onOpen }: { books: Books; nameOf: (worker: string) => string; onOpen: (one: ShownTry) => void }) {
  const judged = books.shown.tries.filter((one) => one.pick !== null).reverse();
  if (judged.length === 0) return null;
  return (
    <section>
      <h3>Your comparisons</h3>
      <ul className="bk-tasks">
        {judged.map((one) => {
          const picked = pickedSide(one);
          return (
            <li key={one.id}>
              <span className="bk-who">
                <button type="button" className="bk-link" onClick={() => onOpen(one)}>
                  {one.job}
                </button>
                <span className="bk-dim">
                  {nameOf(one.worker)}, {modelName(one.from)} and {modelName(one.to)}
                </span>
              </span>
              <span className="bk-dim bk-small">{picked === "same" ? "No difference" : `Preferred ${modelName(one[picked])}`}</span>
            </li>
          );
        })}
      </ul>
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
