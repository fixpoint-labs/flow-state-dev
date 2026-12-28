/** Every model the team is set up with: what each is used for, how well it scores at a kind of work, what it costs, and where another would fit better. */
import { type ReactNode, useId, useMemo, useRef, useState } from "react";
import { type Books, type Configured, type Teammate, type Trying, useCatalog, useKept } from "./api";
import { factsOf, type Facts, fitLine, fitsFor, leads, outsideFits, SOURCES, USUAL, type Weighing, type Work, WORKS, workOf } from "./fit";
import { Chevron, listPrice, Moved, type Move } from "./overview";
import { costAt, heldUp, inForce, longNote, modelName, money, percent, sameModel, tokenCount, type Tokens, tokensOf, verdictOf, whyNot } from "./rules";
import { Button, Problem } from "./shared/parts";

const OUTSIDE = 3;
const day = (at: number | string) => new Date(typeof at === "string" ? `${at}T12:00:00Z` : at).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });
const list = (words: readonly string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

export function Models({ books, onTry }: { books: Books; onTry: (trying: Trying) => void }) {
  const { catalog, busy, problem, again } = useCatalog();
  const [chosen, setChosen] = useKept("budget-keeper.work", WORKS[0].id);
  const [failed, setFailed] = useState<string>();
  const [moving, setMoving] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const work = workOf(chosen);
  const facts = useMemo(() => factsOf(catalog), [catalog]);
  const weighing: Weighing = { work, facts, prices: books.prices };
  const team = books.team;
  // What everybody used this month, to price a whole month on each model.
  const month = useMemo(() => tokensUsed(books, () => true), [books.usage]);
  const rated = books.models
    .map((one) => ({ ...one, score: facts(one.id)?.scores[work.id] ?? null, users: team.filter(({ id }) => sameModel(books.modelOf(id), one.id)) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || modelName(a.id).localeCompare(modelName(b.id)));
  const move: Move = async (doing) => {
    setMoving(true);
    const why = await doing();
    setFailed(why);
    setMoving(false);
    if (why === undefined) title.current?.focus();
  };
  const moved = books.shown.switches.filter((one) => books.here(one.worker) && inForce(one, books.modelOf(one.worker)));
  const compare = (worker: string, to: string) => onTry({ worker, to, period: "month", back: "models" });

  // One entry for each model in use, not for each teammate: most of a team runs on the same one.
  const fits = rated.flatMap(({ id: from, users }) => {
    if (users.length === 0) return [];
    const tokens = tokensUsed(books, (worker) => users.some(({ id }) => id === worker)) ?? USUAL;
    return fitsFor(weighing, from, books.available, tokens).map((fit) => ({ ...fit, from, users }));
  });
  const outside = catalog === null ? [] : outsideFits(weighing, books.models.map((one) => one.id), Object.keys(books.list.prices), month ?? USUAL, OUTSIDE);
  const scored = rated.filter((one) => one.score !== null);
  const source = SOURCES[work.from];

  return (
    <div className="bk-overview">
      <header className="bk-head">
        <h2 ref={title} tabIndex={-1}>
          {books.models.length === 1 ? "One model is set up" : `${books.models.length} models are set up`}
        </h2>
        <p className="bk-dim">
          {scored.length > 1 ? (
            <>
              <b>{top(scored, work)}</b>{" "}
            </>
          ) : null}
          Pick the kind of work that matters to you, and see how your models compare at it.
        </p>
      </header>
      {catalog === null && problem !== undefined ? (
        <Problem onRetry={() => void again()}>The test scores didn't load, so only prices are shown. {problem}</Problem>
      ) : problem !== undefined ? (
        <Problem onRetry={() => void again()}>These scores are from {day(catalog!.at)}. Newer ones didn't load. {problem}</Problem>
      ) : null}
      {failed === undefined ? null : <Problem>{failed}</Problem>}
      {moved.length === 0 ? null : <Moved books={books} moved={moved} nameOf={(worker) => books.teamOf(worker).name} move={move} busy={moving} />}

      <section>
        <div className="bk-toolbar bk-work">
          <label className="bk-inline">
            Kind of work
            <select className="bk-field" value={work.id} onChange={(event) => setChosen(event.target.value)}>
              {(Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map((from) => (
                <optgroup key={from} label={SOURCES[from].name}>
                  {WORKS.filter((one) => one.from === from).map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <span className="bk-dim bk-small" role="status">
            {busy ? "Getting the latest scores" : catalog === null ? "" : (
              <>
                Scores by <Out href={source.url}>{source.name}</Out>, through <Out href="https://openrouter.ai/models">OpenRouter</Out>, read {day(catalog.at)}
              </>
            )}
          </span>
        </div>
        <div className="bk-cost bk-rated bk-columns" aria-hidden>
          <span>Model</span>
          <span>{work.label}</span>
          <span className="bk-wide">Read / written, 1M tokens</span>
          <span>{month === null ? "" : "Your month on it"}</span>
          <span />
        </div>
        <ul className="bk-costs">
          {rated.map((one) => (
            <Rated key={one.id} one={one} users={one.users} most={scaleOf(work, scored.map(({ score }) => score!))} month={month} books={books} facts={facts(one.id)} known={catalog !== null} work={work} best={leads(facts, one.id, books.models.map(({ id }) => id))} busy={moving} move={move} onCompare={compare} />
          ))}
        </ul>
        <p className="bk-dim bk-small bk-under">
          {source.how}
          {month === null ? "" : " “Your month on it” is what all your team's tokens this month would have cost on that model alone, if its replies were as long."}
          {" "}Prices are the AI Gateway's list of {day(books.list.on)}, or your own.
        </p>
      </section>

      {catalog === null || team.length === 0 ? null : (
        <section aria-label="Better fits on your team">
          <h3>Better fits on your team</h3>
          {fits.length === 0 ? null : <p className="bk-dim bk-small">
            Models you already have that score higher {atWork(work)} for no more money, or about the same for much less. No test here covers everyday writing, or your own work: Compare puts one of your jobs to both.
          </p>}
          {fits.length === 0 ? (
            <p className="bk-none">{noFit(books, scored.length, work)}</p>
          ) : (
            <ul className="bk-offers">
              {fits.map((fit) => {
                const note = longNote(books.prices, fit.from, fit.model);
                return (
                  <li key={`${fit.from} ${fit.model}`}>
                    <span className="bk-grow">
                      <strong>
                        {modelName(fit.model)} instead of {modelName(fit.from)}
                      </strong>
                      <span className="bk-dim">
                        {fitLine(fit, work, percent)}
                        {note === null ? "" : ` ${note}`}
                      </span>
                    </span>
                    <TryFor model={fit.model} team={fit.users} books={books} busy={moving} move={move} onCompare={compare} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {outside.length === 0 ? null : (
        <section aria-label="Worth adding">
          <h3>Worth adding</h3>
          <p className="bk-dim bk-small">
            Models you don't have that score higher than one of yours {atWork(work)} for no more money, or about the same for much less. To use one, add its id in Settings, under “Models a teammate can be given”. Teammates then says whether your keys reach it.
          </p>
          <ul className="bk-offers">
            {outside.map((one) => (
              <li key={one.model}>
                <span className="bk-grow">
                  <strong>
                    {modelName(one.model)} <span className="bk-dim bk-num">{one.score}</span>
                  </strong>
                  <span className="bk-dim">
                    {fitLine(one, work, percent).replace(/\.$/, "")}, next to your {modelName(one.than)}.
                  </span>
                </span>
                <Copy text={one.model} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {books.sample ? null : (
        <Button className="bk-again" disabled={busy} onClick={() => void Promise.all([again(), books.refreshPrices().then(setFailed)])}>
          {busy ? "Checking" : "Check scores and prices again"}
        </Button>
      )}
    </div>
  );
}

type RatedModel = Configured & { readonly score: number | null };

function Rated({ one, users, most, month, books, facts, known, work, best, busy, move, onCompare }: { one: RatedModel; users: readonly Teammate[]; most: (score: number) => number; month: Tokens | null; books: Books; facts: Facts | undefined; known: boolean; work: Work; best: readonly Work[]; busy: boolean; move: Move; onCompare: (worker: string, to: string) => void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const name = modelName(one.id);
  const found = books.prices(one.id);
  const names = users.map((each) => each.name);
  const uses = [...one.jobs, ...(names.length > 2 ? [`${names.length} teammates`] : names)];
  return (
    <li>
      <button type="button" className="bk-cost bk-rated" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span className="bk-who">
          <span>{name}</span>
          <span className="bk-dim">{one.why !== null ? "Can't answer now" : uses.length === 0 ? "Not in use" : uses.join(", ")}</span>
        </span>
        <span className="bk-share bk-num">
          {one.score === null ? (
            <small>{known ? "no score" : ""}</small>
          ) : (
            <>
              <i aria-hidden>
                <i style={{ width: `${most(one.score) * 100}%` }} />
              </i>
              <span className="bk-hidden">{work.label} </span>
              <b>{one.score}</b>
            </>
          )}
        </span>
        <span className="bk-num bk-wide">{found === null ? <small>not known</small> : `${listPrice(found.price[0])} / ${listPrice(found.price[1])}`}</span>
        <span className="bk-usd bk-num">{month === null ? "" : found === null ? <small>no price</small> : money(costAt(found.price, month))}</span>
        <Chevron />
      </button>
      {open ? (
        <div id={id} className="bk-inside bk-model-more">
          {one.why === null ? null : <p className="bk-wrong">No account you set up can serve this model: {one.why}</p>}
          {facts === undefined ? (
            known ? <p className="bk-dim">OpenRouter's list doesn't have this model, so nothing is known here but its price.</p> : null
          ) : (
            <>
              {facts.about === "" ? null : (
                <p>
                  {facts.about} <span className="bk-dim">OpenRouter's description.</span>
                </p>
              )}
              {names.length < 3 ? null : <p>{list(names)} run on it.</p>}
              {best.length === 0 ? null : <p>Scores highest of your models {atWork(...best)}.</p>}
              <dl className="bk-facts">
                <Fact name="Takes at once">{facts.context === null ? "not known" : `${tokenCount(facts.context)} tokens`}</Fact>
                <Fact name="Reads">{list(["text", ...facts.reads.map((kind) => (kind === "image" ? "images" : kind === "file" ? "files" : kind))])}</Fact>
                <Fact name="Can use tools">{facts.tools ? "yes" : "no"}</Fact>
                <Fact name="Listed since">{facts.added === null ? "not known" : day(facts.added)}</Fact>
              </dl>
              <Scores facts={facts} />
            </>
          )}
          <Give model={one} books={books} busy={busy} move={move} onCompare={onCompare} />
        </div>
      ) : null}
    </li>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** Every score there is for a model, by who measured it. */
function Scores({ facts }: { facts: Facts }) {
  const from = (Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map((source) => ({ source, works: WORKS.filter((work) => work.from === source && facts.scores[work.id] !== undefined) })).filter(({ works }) => works.length > 0);
  if (from.length === 0) return <p className="bk-dim">Neither Artificial Analysis nor Design Arena has a score for it in this list.</p>;
  return (
    <div className="bk-scores">
      {from.map(({ source, works }) => (
        <dl key={source} className="bk-facts" aria-label={`Scores by ${SOURCES[source].name}`}>
          <p className="bk-dim">{SOURCES[source].name}</p>
          {works.map((work) => (
            <Fact key={work.id} name={work.label}>
              {facts.scores[work.id]}
            </Fact>
          ))}
        </dl>
      ))}
    </div>
  );
}

/** What can be done with a model from its own entry: try it for anybody who isn't on it yet. */
function Give({ model, books, ...rest }: { model: Configured; books: Books } & Acting) {
  if (!model.ready) return model.why === null ? <p className="bk-dim bk-small">To give it to a teammate, add it in Settings, under “Models a teammate can be given”.</p> : null;
  const others = books.team.filter(({ id }) => !sameModel(books.modelOf(id), model.id));
  return others.length === 0 ? null : <TryFor model={model.id} team={others} books={books} {...rest} />;
}

type Acting = { readonly busy: boolean; readonly move: Move; readonly onCompare: (worker: string, to: string) => void };
/** Give one of `team` this model, or put a job of theirs to it first. Starts with whoever used the most this month. */
function TryFor({ model, team, books, busy, move, onCompare }: { model: string; team: readonly Teammate[]; books: Books } & Acting) {
  const [picked, setPicked] = useState<string>();
  const used = (worker: string) => tokensOf(tokensUsed(books, (one) => one === worker) ?? { input: 0, output: 0 });
  const one = team.find(({ id }) => id === picked) ?? team.reduce((most, each) => (used(each.id) > used(most.id) ? each : most));
  const from = books.modelOf(one.id);
  const cant = whyNot(books.list, from, model);
  const verdict = verdictOf(books.shown.tries, one.id, from, model);
  return (
    <span className="bk-actions bk-give">
      {team.length === 1 ? (
        <span>For {one.name}</span>
      ) : (
        <label className="bk-inline">
          For
          <select className="bk-field" value={one.id} onChange={(event) => setPicked(event.target.value)}>
            {team.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {cant === null ? (
        <Button aria-label={`Compare ${modelName(model)} for ${one.name}`} onClick={() => onCompare(one.id, model)}>
          Compare
        </Button>
      ) : null}
      <Button disabled={busy} aria-label={`Switch ${one.name} to ${modelName(model)}`} onClick={() => void move(() => books.move(one.id, model))}>
        Switch
      </Button>
      {verdict.judged === 0 && cant === null ? null : <span className="bk-dim bk-small">{verdict.judged > 0 ? `${heldUp(verdict)}.` : cant}</span>}
    </span>
  );
}

/** A model's id, to paste into Settings. Where the browser won't copy, as on a plain HTTP address, it is there to select. */
function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => undefined);
  return (
    <span className="bk-actions">
      <code>{text}</code>
      {navigator.clipboard === undefined ? null : (
        <Button aria-label={`Copy ${text}`} onClick={copy}>
          <span role="status">{copied ? "Copied" : "Copy"}</span>
        </Button>
      )}
    </span>
  );
}

const Out = ({ href, children }: { href: string; children: string }) => (
  <a className="bk-link" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

const inWords = (work: Work) => work.label.charAt(0).toLowerCase() + work.label.slice(1);
/** "overall", "at coding and legal" or "overall and at coding". */
function atWork(...works: readonly Work[]): string {
  const [all, rest] = [works.some((one) => one.id === "overall"), works.filter((one) => one.id !== "overall").map(inWords)];
  return [...(all ? ["overall"] : []), ...(rest.length > 0 ? [`at ${rest.length < 5 ? list(rest) : `${rest.length} of the kinds below`}`] : [])].join(" and ");
}

/** The strongest of the team's models at `work`, and by how much. */
function top(scored: readonly RatedModel[], work: Work): string {
  const [first, second] = scored as readonly [RatedModel, RatedModel];
  const near = first.score! - second.score! <= SOURCES[work.from].level;
  return near ? `${modelName(first.id)} and ${modelName(second.id)} are about level ${atWork(work)}.` : `${modelName(first.id)} scores highest ${atWork(work)}.`;
}
/** How long a score's bar is, 0 to 1. A rating has no zero, so its bars start a little under the lowest one shown. */
function scaleOf(work: Work, scores: readonly number[]): (score: number) => number {
  if (work.from === "aa") return (score) => Math.min(1, score / 100);
  const [low, high] = [Math.min(...scores) - 100, Math.max(...scores)];
  return (score) => (score - low) / (high - low);
}
function noFit(books: Books, scored: number, work: Work): string {
  if (books.available.length < 2) return "Your team has one model to choose from, so there is nothing to swap. The list below shows what you could add.";
  if (scored < 2) return `Fewer than two of your models have a score ${atWork(work)}, so none can be weighed against another.`;
  return `Nobody would plainly gain from a swap ${atWork(work)}: each other model you have either scores lower or costs more. The table shows the trade.`;
}
/** This month's tokens on models of the teammates `who` picks, or `null` when there are none. */
function tokensUsed(books: Books, who: (worker: string) => boolean): Tokens | null {
  const sources = books.usage.month.filter((one) => who(one.worker)).flatMap((one) => one.bySource.filter((source) => source.kind === "model"));
  const used = { input: sources.reduce((sum, one) => sum + one.inputTokens, 0), output: sources.reduce((sum, one) => sum + one.outputTokens, 0) };
  return used.input + used.output === 0 ? null : used;
}
