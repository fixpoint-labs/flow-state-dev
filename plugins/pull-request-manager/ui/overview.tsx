/** The two lists: every open pull request with what it still needs, and those reviewed here. */
import { useMemo, useState } from "react";
import { Loading } from "@flow-state-dev/workstation/plugin-ui";
import { type Board, EVERYTHING, type Filter, KINDS, passes, reviewedHere, type ReviewedHere, type Row, rowsOf, STATES, WHOSE } from "./rules";
import { ago, count, KIND_WORDS, modelNames, reviewWords, sizeOf, STATE_WORDS, WHOSE_WORDS, whoWrote } from "./words";

const KEPT = "pull-request-manager.filter";
function kept(): Filter {
  try {
    const { state, kind, whose } = { ...EVERYTHING, ...(JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Partial<Filter>) };
    return { state: [...STATES, "all"].includes(state) ? state : "all", kind: [...KINDS, "security", "all"].includes(kind) ? kind : "all", whose: [...WHOSE, "all"].includes(whose) ? whose : "all" };
  } catch {
    return EVERYTHING;
  }
}

/** Between the two lists. */
export function Lists({ board, reviewed, onChoose }: { board: Board; reviewed: boolean; onChoose: (reviewed: boolean) => void }) {
  return (
    <div className="prm-lists" role="group" aria-label="Which pull requests">
      <button type="button" className="prm-chip" aria-pressed={!reviewed} onClick={() => onChoose(false)}>
        All open <span>{board.total}</span>
      </button>
      <button type="button" className="prm-chip" aria-pressed={reviewed} onClick={() => onChoose(true)}>
        Reviewed here <span>{Object.keys(board.reviews).length}</span>
      </button>
    </div>
  );
}

export function ReviewedList({ board, now, onOpen }: { board: Board; now: number; onOpen: (n: number) => void }) {
  const all = useMemo(() => reviewedHere(board, rowsOf(board)), [board]);
  if (all.length === 0) return <p className="prm-empty">Nothing was reviewed here yet. Open a pull request and press Review.</p>;
  return (
    <ul className="prm-rows" aria-label="Reviewed here, the newest review first">
      {all.map((one) => (
        <ReviewedEntry key={one.n} one={one} listed={board.at !== null} now={now} onOpen={() => onOpen(one.n)} />
      ))}
    </ul>
  );
}
function ReviewedEntry({ one: { n, title, review, row }, listed, now, onOpen }: { one: ReviewedHere; listed: boolean; now: number; onOpen: () => void }) {
  return (
    <li>
      <button type="button" onClick={onOpen}>
        <span className="prm-what">
          <strong>{title}</strong>
          <small>
            #{n} · {modelNames(review.models)}, {ago(review.at, now)}
          </small>
        </span>
        <span className="prm-tags">{row !== undefined ? <span className="prm-tag">{STATE_WORDS[row.stands.state]}</span> : listed ? <span className="prm-tag">Not open any more</span> : null}</span>
        <span className="prm-missing">
          <span>{reviewWords(review, row?.pull.head)}</span>
        </span>
      </button>
    </li>
  );
}

export function Overview({ board, now, onOpen }: { board: Board; now: number; onOpen: (n: number) => void }) {
  const [filter, setFilter] = useState(kept);
  const rows = useMemo(() => rowsOf(board), [board]);
  const choose = (next: Partial<Filter>) => {
    const all = { ...filter, ...next };
    setFilter(all);
    try {
      localStorage.setItem(KEPT, JSON.stringify(all));
    } catch {
      // Only the next visit forgets it.
    }
  };
  if (board.at === null) return board.trouble === null ? <Loading label="Reading GitHub" /> : null;
  /** How many there would be with this choice, the others left as they are. */
  const many = (next: Partial<Filter>) => rows.filter((row) => passes(row, { ...filter, ...next })).length;
  const shown = rows.filter((row) => passes(row, filter));
  return (
    <>
      <div className="prm-states" role="group" aria-label="By status">
        {STATES.map((state) => (
          <button key={state} type="button" data-state={state} aria-pressed={filter.state === state} onClick={() => choose({ state: filter.state === state ? "all" : state })}>
            <strong>{many({ state })}</strong>
            {STATE_WORDS[state]}
          </button>
        ))}
      </div>
      <div className="prm-filters">
        <div role="group" aria-label="By category">
          {(["all", ...KINDS, "security"] as const).map((kind) => {
            const n = many({ kind });
            return n === 0 && kind !== "all" && filter.kind !== kind ? null : (
              <button key={kind} type="button" className="prm-chip" aria-pressed={filter.kind === kind} onClick={() => choose({ kind })}>
                {kind === "all" ? "All" : KIND_WORDS[kind][1]} <span>{n}</span>
              </button>
            );
          })}
        </div>
        <label>
          From
          <select className="wsp-field" value={filter.whose} onChange={(event) => choose({ whose: event.target.value as Filter["whose"] })}>
            <option value="all">everyone ({many({ whose: "all" })})</option>
            {WHOSE.map((whose) => (
              <option key={whose} value={whose}>
                {{ ours: "our own team", outside: "outside contributors", bot: "bots" }[whose]} ({many({ whose })})
              </option>
            ))}
          </select>
        </label>
      </div>
      {STATES.map((state) => {
        const here = shown.filter((row) => row.stands.state === state);
        return here.length === 0 ? null : (
          <section key={state} aria-label={STATE_WORDS[state]}>
            <h3>
              {STATE_WORDS[state]} <span className="prm-quiet">{here.length}</span>
            </h3>
            <ul className="prm-rows">
              {here.map((row) => (
                <Entry key={row.pull.n} row={row} now={now} onOpen={() => onOpen(row.pull.n)} />
              ))}
            </ul>
          </section>
        );
      })}
      {shown.length === 0 ? (
        <p className="prm-empty">
          {rows.length === 0 ? "No pull request is open." : "None fits this choice."}{" "}
          {rows.length === 0 ? null : (
            <button type="button" className="prm-link" onClick={() => choose(EVERYTHING)}>
              Show all {rows.length}
            </button>
          )}
        </p>
      ) : null}
      <p className="prm-quiet">
        Read from GitHub {ago(board.at, now)}, and again every two minutes while this is open.
        {board.total > rows.length ? ` ${count(board.total, "pull request")} are open. The ${rows.length} touched most recently are listed.` : ""}
      </p>
    </>
  );
}

function Entry({ row: { pull, stands, review, security }, now, onOpen }: { row: Row; now: number; onOpen: () => void }) {
  const missing = [...stands.items, ...stands.waits];
  return (
    <li>
      <button type="button" onClick={onOpen} data-state={stands.state}>
        <span className="prm-what">
          <strong>{pull.title}</strong>
          <small>
            #{pull.n} · {whoWrote(pull)} · {sizeOf(pull)} · touched {ago(pull.updated, now)}
          </small>
        </span>
        <span className="prm-tags">
          <span className="prm-tag">{KIND_WORDS[pull.kind][0]}</span>
          {review === undefined ? null : <span className="prm-tag" data-tone="reviewed">Reviewed</span>}
          {pull.whose === "outside" ? <span className="prm-tag">{WHOSE_WORDS.outside}</span> : null}
          {security === null ? null : (
            <span className="prm-tag" data-tone={security === "found" ? "problem" : undefined}>
              {security === "found" ? "Security finding" : "Security"}
            </span>
          )}
        </span>
        <span className="prm-missing">
          {missing.length === 0 ? <span>{pull.draft ? "Nothing else outstanding" : "Nothing outstanding"}</span> : missing.slice(0, 2).map((one) => <span key={one.id}>{one.text}</span>)}
          {missing.length > 2 ? <small>and {missing.length - 2} more</small> : null}
          {review === undefined ? null : <small>{reviewWords(review, pull.head)}</small>}
        </span>
      </button>
    </li>
  );
}
