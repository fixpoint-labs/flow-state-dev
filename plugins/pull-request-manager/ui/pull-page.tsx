/** One pull request: what is outstanding, what to look at closely, and its reviews. */
import { useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useLook, useReviewed } from "./api";
import { FixButton, FixerProvider, FixLine, useFixer } from "./fix";
import { NewReview } from "./new-review";
import { type Board, isRunning, type Item, type Kind, KINDS, linkTo, type Reviewed, type Row, rowsOf } from "./rules";
import { RunView } from "./run-view";
import { ago, count, KIND_WORDS, modelNames, moment, sizeOf, STATE_ONE, whoWrote } from "./words";

interface Props {
  readonly n: number;
  readonly board: Board;
  readonly now: number;
  /** Reached from the reviewed ones: its reviews come first. */
  readonly fromReviewed: boolean;
  /** Another one, or without a number the list it was opened from. */
  readonly onOpen: (n?: number) => void;
  readonly openTask: WorkstationLinks["openTask"];
  /** In the sample: its reviews, and nothing that needs the server. */
  readonly sample?: Reviewed | null;
}
export function PullPage(props: Props) {
  const row = rowsOf(props.board).find((one) => one.pull.n === props.n);
  return props.sample === undefined && row !== undefined ? <Fixable {...props} row={row} /> : <Page {...props} row={row} />;
}
function Fixable(props: Props & { readonly row: Row }) {
  return (
    <FixerProvider value={useFixer(props.row.pull, props.board.repository!)}>
      <Page {...props} />
    </FixerProvider>
  );
}
function Page({ n, row, board, now, fromReviewed, onOpen, openTask, sample }: Props & { readonly row: Row | undefined }) {
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    top.current?.focus({ preventScroll: true });
  }, [n]);
  const facts =
    row === undefined ? (
      <p>
        {board.at === null ? "GitHub hasn’t been read yet. " : "It isn’t among the open pull requests any more. "}
        <a href={linkTo(board.repository!, n)} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
      </p>
    ) : (
      <Facts row={row} board={board} now={now} onOpen={onOpen} openTask={openTask} live={sample === undefined} />
    );
  const reviews = sample !== undefined ? sample === null ? <p className="prm-empty">Not reviewed in this sample. Number 214 is.</p> : <Reviews n={n} row={row} board={board} reviewed={sample} live={false} /> : <Live n={n} row={row} board={board} />;
  return (
    <>
      <div>
        <button type="button" className="prm-link" onClick={() => onOpen()}>
          {fromReviewed ? "Reviewed here" : "All pull requests"}
        </button>
      </div>
      <h2 ref={top} tabIndex={-1} className="prm-title">
        {row?.pull.title ?? board.reviews[n]?.title ?? `Pull request ${n}`} <span className="prm-quiet">#{n}</span>
      </h2>
      {fromReviewed ? reviews : facts}
      {fromReviewed ? facts : reviews}
    </>
  );
}

function Facts({ row: { pull, stands, review }, board, now, onOpen, openTask, live }: { row: Row; board: Board; now: number; onOpen: (n: number) => void; openTask: Props["openTask"]; live: boolean }) {
  const { act, busy, problem } = useAct();
  const repository = board.repository!;
  const entry = (one: Item) => (
    <li key={one.id}>
      {one.to === "" ? (
        // Not a link: Workstation reads a changed address as another place, and leaves this page.
        <button type="button" className="prm-link" onClick={() => document.getElementById("prm-reviews")?.focus()}>
          {one.text}
        </button>
      ) : one.id === "stack" ? (
        <button type="button" className="prm-link" onClick={() => onOpen(Number(one.to))}>
          {one.text}
        </button>
      ) : (
        <a href={linkTo(repository, pull.n, one.to.slice(String(pull.n).length))} target="_blank" rel="noreferrer">
          {one.text}
        </a>
      )}
      {one.id === "checks" ? <FixButton what="checks" /> : null}
    </li>
  );
  const HOW: Partial<Record<typeof pull.kindBy, string>> = { title: "from its title", label: "from its label", files: "from its files", branch: "from its branch", model: "sorted by a model", you: "your choice" };
  return (
    <>
      <p className="prm-quiet">
        {whoWrote(pull)} · {sizeOf(pull)} · opened {ago(pull.created, now)}, touched {ago(pull.updated, now)}
        {pull.labels.length === 0 ? "" : ` · ${pull.labels.join(", ")}`}
      </p>
      <div className="prm-buttons">
        <a className="wsp-btn" href={linkTo(repository, pull.n)} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
        <label className="prm-inline">
          Category
          <select className="wsp-field" value={pull.kind} disabled={busy || !live} onChange={(event) => void act("setKind", { n: pull.n, kind: event.target.value as Kind })}>
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_WORDS[kind][0]}
              </option>
            ))}
          </select>
          <span className="prm-quiet">{HOW[pull.kindBy] ?? ""}</span>
          {pull.kindBy === "you" && live ? (
            <button type="button" className="prm-link" onClick={() => void act("setKind", { n: pull.n, kind: null })}>
              Undo
            </button>
          ) : null}
        </label>
      </div>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <section className="prm-stands" data-state={stands.state} aria-label="Where it stands">
        <h3>{STATE_ONE[stands.state]}</h3>
        {stands.items.length === 0 ? null : <ul>{stands.items.map(entry)}</ul>}
        {stands.waits.length === 0 ? null : (
          <>
            <p className="prm-quiet">Will pass by itself</p>
            <ul>{stands.waits.map(entry)}</ul>
          </>
        )}
        {stands.notes.map((note) => (
          <p key={note} className="prm-quiet">
            {note}
          </p>
        ))}
        {pull.touches.length === 0 && !(pull.whose === "outside") ? null : (
          <p>
            <strong>Look closely.</strong> {pull.touches.length > 0 ? `It changes: ${pull.touches.join(", ").toLowerCase().replace("github", "GitHub")}. ` : ""}
            {pull.whose === "outside" ? `It comes from outside your team${pull.first ? ", and is the author’s first here" : ""}.` : ""}
          </p>
        )}
        <FixLine wanted={pull.failed > 0 || (review !== undefined && review.must + review.should + review.minor > 0)} branch={pull.branch} openTask={openTask} />
      </section>
      {live ? <Look n={pull.n} head={pull.head} /> : null}
    </>
  );
}

function Look({ n, head }: { n: number; head: string }) {
  const { looked, problem, retry } = useLook(n, head);
  if (looked === undefined) return problem === undefined ? <Loading label="Loading the description" /> : <Problem onRetry={retry}>The description didn’t load. {problem}</Problem>;
  return (
    <div className="prm-look">
      <details>
        <summary>Description</summary>
        <pre>{looked.body === "" ? "It has none." : looked.body}</pre>
      </details>
      <details>
        <summary>{looked.more ? `The first ${looked.files.length} files` : count(looked.files.length, "file")}</summary>
        <ul>
          {looked.files.map((file) => (
            <li key={file.path}>
              <code>{file.path}</code>{" "}
              <span className="prm-quiet">
                {file.status === "modified" ? "" : `${file.status}, `}+{file.added} −{file.removed}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function Live({ n, row, board }: { n: number; row: Row | undefined; board: Board }) {
  const { value, failed, refresh } = useReviewed(n);
  if (value === undefined) return failed === undefined ? <Loading label="Loading the reviews" /> : <Problem onRetry={refresh}>The reviews didn’t load.</Problem>;
  return <Reviews n={n} row={row} board={board} reviewed={value} live onChanged={refresh} />;
}

function Reviews({ n, row, board, reviewed, live, onChanged = () => {} }: { n: number; row: Row | undefined; board: Board; reviewed: Reviewed | null; live: boolean; onChanged?: () => void }) {
  const runs = reviewed?.runs ?? [];
  // Both hold only until a newer review is there: that one is shown then.
  const latest = runs.at(-1)?.id;
  const [picked, setPicked] = useState<{ readonly id: string; readonly over: string | undefined }>();
  const [againOver, setAgainOver] = useState<string>();
  const again = latest !== undefined && againOver === latest;
  const running = runs.find(isRunning);
  const run = (picked?.over === latest ? runs.find((one) => one.id === picked?.id) : undefined) ?? runs.at(-1);
  const canReview = live && row !== undefined && running === undefined;
  return (
    <section id="prm-reviews" tabIndex={-1} className="prm-reviews" aria-label="Reviews">
      <header className="prm-head">
        <h3>Reviews</h3>
        {runs.length > 1 ? (
          <label className="prm-inline">
            <span className="wsp-hidden">Which review</span>
            <select className="wsp-field" value={run?.id} onChange={(event) => setPicked({ id: event.target.value, over: latest })}>
              {[...runs].reverse().map((one) => (
                <option key={one.id} value={one.id}>
                  {moment(one.at)}, {modelNames(one.models)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {run !== undefined && canReview ? (
          <Button aria-expanded={again} onClick={() => setAgainOver(again ? undefined : latest)}>
            {again ? "Cancel" : "Review again"}
          </Button>
        ) : null}
      </header>
      {canReview && (run === undefined || again) ? <NewReview pull={row.pull} /> : null}
      {run === undefined ? (canReview ? null : <p className="prm-empty">Nobody reviewed it here.</p>) : <RunView key={run.id} run={run} reviewed={reviewed!} head={row?.pull.head} repository={board.repository!} n={n} live={live} onChanged={onChanged} />}
    </section>
  );
}
