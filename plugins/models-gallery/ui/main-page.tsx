/** The gallery (`workstation.pages`): models worth trying, every model by rank, and yours. Opened on one model, it is that model. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { type Enabled, type Gallery, type Shown, useFetched, useGallery } from "./api";
import { Add, State } from "./add";
import { Detail } from "./detail";
import { isNew, matches, type Order, picks, ranked, sameModel, SOURCES, type Work, WORKS, workOf } from "./rules";
import { day, list, Out, price, SettingsLink, Tag, useKept } from "./words";
import "./models-gallery.css";

const PAGE = "models-gallery";
const FIRST = 20;
const dayStart = (at: number) => at - (at % 86_400_000);
const TABS = [
  { id: "score", label: "Top ranked" },
  { id: "used", label: "Most used" },
  { id: "new", label: "Newest" },
  { id: "mine", label: "Yours" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export default function MainPage({ item, openPage }: WorkstationLinks & { item?: string }) {
  const { gallery, failed, refresh } = useGallery();
  const { busy, problem, fetchAgain } = useFetched(gallery?.due, refresh);
  const open = (id?: string) => openPage(PAGE, id);
  const model = item === undefined ? undefined : gallery?.models.find((one) => sameModel(one.id, item));

  return (
    <Screen accent="iris" className="mg-root mg-page">
      {failed === undefined ? null : <Problem onRetry={refresh}>{gallery === undefined ? "The gallery didn't load." : "This may be out of date."} {failed}</Problem>}
      {gallery === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : gallery.at === null ? (
        problem === undefined ? <Loading label="Getting the list of models" /> : <Problem onRetry={() => void fetchAgain()}>The list of models didn't load. {problem}</Problem>
      ) : item !== undefined ? (
        model === undefined ? (
          <>
            <Button look="quiet" className="mg-back" onClick={() => open()}>← All models</Button>
            <p>OpenRouter doesn't list {item}, so there is nothing to show about it.</p>
          </>
        ) : (
          <Detail key={model.id} model={model} gallery={gallery} onBack={() => open()} />
        )
      ) : (
        <Overview gallery={gallery} at={gallery.at} busy={busy} problem={problem} onFetch={() => void fetchAgain()} onOpen={open} />
      )}
    </Screen>
  );
}

function Overview({ gallery, at, busy, problem, onFetch, onOpen }: { gallery: Gallery; at: number; busy: boolean; problem: string | undefined; onFetch: () => void; onOpen: (id: string) => void }) {
  const { models, mine } = gallery;
  const now = Date.now();
  const today = dayStart(now);
  const featured = useMemo(() => picks(models, mine, today, (one) => one.served.id !== null), [models, mine, today]);
  const fresh = models.filter((one) => isNew(one, now)).length;
  return (
    <>
      <header className="mg-head">
        <div>
          <h2>{featured.length === 0 ? "You have the models worth having" : "Worth trying"}</h2>
          <p className="mg-dim">
            {mine.length === 1 ? "Workstation is set up with one model." : `Workstation is set up with ${mine.length} models.`} {models.length} on OpenRouter can run a teammate{fresh === 0 ? "" : `, ${fresh} of them added in the last two weeks`}.
          </p>
        </div>
        <span className="mg-when">
          <span className="mg-dim mg-small" role="status">{busy ? "Getting the latest list" : `As of ${day(at)}`}</span>
          <Button disabled={busy} onClick={onFetch}>Refresh</Button>
        </span>
      </header>
      {problem === undefined ? null : <Problem onRetry={onFetch}>This list is from {day(at)}. A newer one didn't load. {problem}</Problem>}
      {gallery.locked === null ? null : <p className="wsp-note">{gallery.locked}</p>}
      {featured.length === 0 ? null : (
        <ul className="mg-cards" aria-label="Worth trying">
          {featured.map(({ model, why: reasons }) => (
            <li key={model.id} className="mg-card">
              <button type="button" className="mg-open" onClick={() => onOpen(model.id)}>
                <span className="mg-dim mg-small">
                  {model.maker} {isNew(model, now) ? <Tag tone="new">New</Tag> : null}
                </span>
                <strong>{model.name}</strong>
              </button>
              <ul className="mg-why">
                {reasons.map((one) => (
                  <li key={one}>{one}</li>
                ))}
              </ul>
              <p className="mg-dim mg-small mg-num">{price(model)} per 1M tokens</p>
              <Add model={model} gallery={gallery} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      )}
      <Ranking gallery={gallery} onOpen={onOpen} />
    </>
  );
}

function Ranking({ gallery, onOpen }: { gallery: Gallery; onOpen: (id: string) => void }) {
  const [tab, setTab] = useKept("models-gallery.tab", "score");
  const [chosen, setChosen] = useKept("models-gallery.work", WORKS[0].id);
  const [text, setText] = useState("");
  const [others, setOthers] = useState(false);
  const [all, setAll] = useState(false);
  const work = workOf(chosen);
  const { models, mine } = gallery;
  const has = (id: string) => mine.some((one) => sameModel(one.id, id));
  const order: Order = tab === "used" || tab === "new" ? tab : "score";
  const rows = useMemo(() => ranked(models, order, work).map((model, at) => ({ model, rank: at + 1 })), [models, order, work]);
  const shown = rows.filter(({ model }) => (text.trim() === "" || matches(model, text.trim())) && !(others && has(model.id)));
  const source = SOURCES[work.from];
  const top = models.reduce((most, one) => Math.max(most, one.scores[work.id] ?? 0), 0);
  return (
    <section>
      <div className="mg-bar">
        <div className="mg-tabs" role="group" aria-label="Which models">
          {TABS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setAll(false); }}>
              {label}{id === "mine" ? ` (${mine.length})` : ""}
            </button>
          ))}
        </div>
        {tab === "mine" ? null : (
          <div className="mg-filters">
            {order === "score" ? <WorkPicker work={work} onPick={setChosen} /> : null}
            <input className="wsp-field mg-search" type="search" placeholder="Find a model" aria-label="Find a model" value={text} onChange={(event) => setText(event.target.value)} />
            <label className="mg-check">
              <input type="checkbox" checked={others} onChange={(event) => setOthers(event.target.checked)} /> Only ones I don't have
            </label>
          </div>
        )}
      </div>
      {tab === "mine" ? (
        <Yours gallery={gallery} onOpen={onOpen} />
      ) : shown.length === 0 ? (
        <p className="mg-none">{text.trim() === "" ? (rows.length === 0 ? (order === "score" ? `No model here has a score for ${work.label} yet.` : "There are no models on this list.") : "You have every model on this list.") : `No model here matches “${text.trim()}”.`}</p>
      ) : (
        <>
          <Columns score={order === "score" ? work.label : order === "used" ? `${WORKS[0].label} score` : "Listed"} />
          <ol className="mg-rows">
            {(all ? shown : shown.slice(0, FIRST)).map(({ model, rank }) => (
              <li key={model.id} className="mg-row">
                <span className="mg-rank mg-num">{order === "new" ? "" : rank}</span>
                <Name model={model} onOpen={onOpen} />
                {order === "new" ? <span className="mg-num mg-dim">{day(model.added!, "short")}</span> : <Score model={model} work={order === "score" ? work : WORKS[0]} top={order === "score" ? top : undefined} />}
                <span className="mg-price mg-num">{price(model)}</span>
                <span className="mg-end"><Add model={model} gallery={gallery} onOpen={onOpen} /></span>
              </li>
            ))}
          </ol>
          {all || shown.length <= FIRST ? null : <Button className="mg-more" onClick={() => setAll(true)}>Show all {shown.length}</Button>}
        </>
      )}
      <p className="mg-dim mg-small mg-under">
        {tab === "score" ? <>{source.how} Scores by <Out href={source.url}>{source.name}</Out>, through <Out href="https://openrouter.ai/models">OpenRouter</Out>. Models it hasn't tested aren't on this list. </> : null}
        {tab === "used" ? <>Ranked by tokens used on <Out href="https://openrouter.ai/rankings">OpenRouter</Out> last week, among models that can run a teammate. Overall scores by <Out href={SOURCES.aa.url}>Artificial Analysis</Out>. </> : null}
        {tab === "new" ? <>By the day <Out href="https://openrouter.ai/models">OpenRouter</Out> listed each. </> : null}
        {tab === "mine" ? "To change the team's model, or the model for one type of work, open Settings." : "Prices are OpenRouter's. With a key of your own, the maker's price is what you pay."}
      </p>
    </section>
  );
}

const Columns = ({ score }: { score: string }) => (
  <div className="mg-row mg-columns" aria-hidden>
    <span />
    <span>Model</span>
    <span>{score}</span>
    <span className="mg-price">Read / written, 1M tokens</span>
    <span />
  </div>
);

function Name({ model, onOpen, children }: { model: Shown; onOpen: (id: string) => void; children?: string }) {
  return (
    <button type="button" className="mg-name" onClick={() => onOpen(model.id)}>
      <span>
        <b>{model.name}</b> {isNew(model, Date.now()) ? <Tag tone="new">New</Tag> : null}
      </span>
      <span className="mg-dim mg-small">{children ?? model.maker}</span>
    </button>
  );
}

function Score({ model, work, top }: { model: Shown; work: Work; top?: number }) {
  const score = model.scores[work.id];
  if (score === undefined) return <span className="mg-dim mg-small">Not tested</span>;
  // An arena rating starts near 1,200, so its bar does too, a little lower to leave the last one something.
  const floor = work.from === "da" ? 1_000 : 0;
  return (
    <span className="mg-score mg-num">
      <b>{Math.round(score).toLocaleString("en-US")}</b>
      {top === undefined ? null : <i aria-hidden><i style={{ width: `${Math.max(2, (100 * (score - floor)) / (top - floor))}%` }} /></i>}
    </span>
  );
}

function WorkPicker({ work, onPick }: { work: Work; onPick: (id: string) => void }) {
  return (
    <select className="wsp-field mg-work" aria-label="Type of work" value={work.id} onChange={(event) => onPick(event.target.value)}>
      {(Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map((from) => (
        <optgroup key={from} label={SOURCES[from].name}>
          {WORKS.filter((one) => one.from === from).map((one) => (
            <option key={one.id} value={one.id}>{one.label}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function Yours({ gallery, onOpen }: { gallery: Gallery; onOpen: (id: string) => void }) {
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [taken, setTaken] = useState<Enabled>();
  const undo = useRef<HTMLButtonElement>(null);
  // The button that was pressed is gone with its row, so focus moves to Undo and isn't lost.
  useEffect(() => {
    if (taken !== undefined) undo.current?.focus();
  }, [taken]);
  const change = async (one: Enabled, doing: Gallery["turnOn"], after: Enabled | undefined) => {
    setBusy(one.id);
    const refused = await doing(one.id);
    setFailed(refused);
    if (refused === undefined) setTaken(after);
    setBusy(undefined);
  };
  const nameFor = (id: string) => gallery.models.find((model) => sameModel(model.id, id))?.name ?? id;
  return (
    <>
      {failed === undefined ? null : <Problem>{failed}</Problem>}
      {taken === undefined ? null : (
        <p className="wsp-note" role="status">
          <span>{nameFor(taken.id)} was taken off your list.</span>
          <button type="button" ref={undo} className="wsp-btn" disabled={busy !== undefined} onClick={() => void change(taken, gallery.turnOn, undefined)}>Undo</button>
        </p>
      )}
      <Columns score={`${WORKS[0].label} score`} />
      <ul className="mg-rows">
        {gallery.mine.map((one) => {
          const model = gallery.models.find((other) => sameModel(other.id, one.id));
          const used = one.users.length === 0 ? "No teammate runs on it" : `Used by ${one.users.length > 4 ? `${one.users.length} teammates` : list(one.users)}`;
          return (
            <li key={one.id} className="mg-row">
              <span />
              {model === undefined ? <span className="mg-name"><b>{one.id}</b><span className="mg-dim mg-small">{used}. Not on OpenRouter's list</span></span> : <Name model={model} onOpen={onOpen}>{used}</Name>}
              {model === undefined ? <span /> : <Score model={model} work={WORKS[0]} />}
              <span className="mg-price mg-num">{model === undefined ? "" : price(model)}</span>
              <span className="mg-end">
                {one.team || one.state !== "ready" ? <State has={one} /> : null}
                {/* Taking off a model someone runs on would leave them with one nobody can give back. */}
                {one.team || one.users.length > 0 || gallery.locked !== null ? null : <Button look="quiet" disabled={busy !== undefined} aria-label={`Remove ${nameFor(one.id)}`} onClick={() => void change(one, gallery.turnOff, one)}>Remove</Button>}
              </span>
            </li>
          );
        })}
      </ul>
      {gallery.mine.some((one) => one.state === "waiting") ? <p className="wsp-note"><span>A model marked “On after a restart” is saved. <SettingsLink>Restart from Settings</SettingsLink> to use it.</span></p> : null}
    </>
  );
}
