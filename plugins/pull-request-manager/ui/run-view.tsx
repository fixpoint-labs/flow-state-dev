/** One review: how far it is, what each model found, and the findings by who found them. */
import { type ReactNode, useState } from "react";
import { Announce, Button, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { useAct } from "./api";
import { FixButton, FixNote } from "./fix";
import { Posting } from "./post";
import { canPost, compared, type Finding, isDisputed, isRunning, leading, lineLink, type Reviewed, type Run, severityOf, tally } from "./rules";
import { codeIn, count, findingMarkdown, foundBy, modelName, modelNames, moment, reviewMarkdown, SEVERITY_WORDS, TOPIC_WORDS, VOTE_WORDS } from "./words";

/** A model's words, with its code as code. */
const drawn = (text: string): ReactNode => codeIn(text).map((part, at) => (at % 2 === 0 ? part : <code key={at}>{part}</code>));

interface Props {
  readonly run: Run;
  readonly reviewed: Reviewed;
  /** The newest version. Undefined once the pull request isn't open any more. */
  readonly head: string | undefined;
  readonly repository: string;
  readonly n: number;
  readonly live: boolean;
  readonly onChanged: () => void;
}
export function RunView({ run, reviewed, head, repository, n, live, onChanged }: Props) {
  const { act, busy, problem } = useAct();
  const going = isRunning(run);
  const open = run.findings.filter((one) => one.settled === null).length;
  const must = run.findings.filter((one) => one.settled === null && severityOf(one) === "must").map((one) => one.id);
  const canSend = live && !going;
  const free = run.findings.filter(canPost);
  /** What the user ticked or unticked. A disputed finding starts unticked. */
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({});
  const isTicked = (one: Finding) => ticks[one.id] ?? !isDisputed(one);
  const ticked = free.filter(isTicked);
  /** What is being posted, and where that is shown: over the findings, or in the card of one. */
  const [posting, setPosting] = useState<{ readonly ids: readonly string[]; readonly card: string | null }>();
  const panel = (card: string | null) => (posting === undefined || posting.card !== card ? null : <Posting key={posting.ids.join()} n={n} run={run.id} ids={posting.ids} onClose={() => setPosting(undefined)} onPosted={onChanged} />);
  const tick = (next: Readonly<Record<string, boolean>>) => {
    setTicks({ ...ticks, ...next });
    // It shows what was ticked before.
    if (posting?.card === null) setPosting(undefined);
  };
  const send = (action: string, input: Record<string, unknown>) => void act(action, { n, run: run.id, ...input }).then(onChanged);
  return (
    <div className="prm-run">
      <p className="prm-quiet">
        {moment(run.at)}, {modelNames(run.models)}, version {run.head.slice(0, 7)}. {count(run.read, "file")} read{run.unread.length === 0 ? "" : `, ${run.unread.length} not`}.
        {run.note === "" ? "" : ` Your instructions: “${run.note}”`}
      </p>
      <Announce>{going ? "The review is running." : run.state === "done" ? `The review is done. ${count(run.findings.length, "finding")}.` : ""}</Announce>
      {going ? (
        <div className="wsp-note">
          <span>
            {run.state === "reading" ? `${modelNames(run.models)} ${run.models.length > 1 ? "are" : "is"} reading the change` : run.models.length > 1 ? "Checking what the others found" : "Going through its findings again"}: {run.done} of {count(run.total, "answer")} in.
          </span>
          <progress value={run.done} max={run.total} aria-label="Answers in" />
          <Button onClick={() => send("stop", {})} disabled={busy}>
            Stop
          </Button>
        </div>
      ) : null}
      {run.state === "failed" ? <Problem>No model gave an answer, so this says nothing about the pull request.</Problem> : null}
      {run.state === "stopped" ? <p className="wsp-note">This review was stopped before its end, so what is below isn’t all.</p> : null}
      {head !== undefined && head !== run.head && !going ? <p className="wsp-note">The pull request changed since this review. Review it again to cover what is new.</p> : null}
      {run.trouble.map((one) => (
        <p key={`${one.model} ${one.why}`} className="wsp-note" data-tone="problem">
          <span>
            {one.model === "" ? "" : `${modelName(one.model)} left something unanswered. `}
            {one.why}
          </span>
        </p>
      ))}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {run.models.length > 1 && run.findings.length > 0 ? <Tally run={run} /> : null}
      {run.state === "done" && run.findings.length === 0 ? <p className="prm-empty">{run.trouble.length === 0 ? "No finding" : "No finding in the parts that were answered"}. That isn’t proof that nothing is wrong.</p> : null}
      {canSend && free.length > 1 ? (
        <div className="prm-post">
          <p>
            <strong>Post on GitHub.</strong> {ticked.length} of {count(free.length, "finding")} ticked, to go as one review.{free.some(isDisputed) ? " Disputed ones start unticked." : ""}
          </p>
          <div className="prm-buttons">
            <Button look="primary" disabled={ticked.length === 0} onClick={() => setPosting({ ids: ticked.map((one) => one.id), card: null })}>
              See the review first
            </Button>
            <Button look="quiet" onClick={() => tick(Object.fromEntries(free.map((one) => [one.id, ticked.length < free.length])))}>
              {ticked.length < free.length ? "Tick all" : "Untick all"}
            </Button>
          </div>
        </div>
      ) : null}
      {panel(null)}
      {compared(run).map((group) => (
        <section key={group.key} aria-label={foundBy(group.models, run.models)}>
          <h4>
            {foundBy(group.models, run.models)} <span className="prm-quiet">{group.findings.length}</span>
          </h4>
          <ul className="prm-findings">
            {group.findings.map((finding) => (
              <Card key={finding.id} finding={finding} run={run} repository={repository} busy={busy || !live} fixable={live && !going && head !== undefined} onSettle={(as) => send("settle", { id: finding.id, as })} ticked={canSend && free.length > 1 && canPost(finding) ? isTicked(finding) : undefined} onTick={(on) => tick({ [finding.id]: on })} onPost={going ? undefined : () => setPosting({ ids: [finding.id], card: finding.id })}>
                {panel(finding.id)}
              </Card>
            ))}
          </ul>
        </section>
      ))}
      {run.unread.length === 0 && run.dropped === 0 ? null : (
        <details className="prm-coverage">
          <summary>
            {[run.unread.length > 0 ? `${count(run.unread.length, "file")} not read` : "", run.dropped > 0 ? `${count(run.dropped, "finding")} dropped` : ""].filter(Boolean).join(", ")}
          </summary>
          {run.dropped > 0 ? <p className="prm-quiet">A finding is dropped when the lines it quotes aren’t in the change.</p> : null}
          <ul>
            {run.unread.map((file) => (
              <li key={file.path}>
                <code>{file.path}</code> <span className="prm-quiet">{file.why}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {open > 0 && !going ? (
        <div className="prm-buttons">
          {live && head !== undefined && must.length > 1 ? <FixButton label={`Fix the ${must.length} must-fix findings`} what={{ run: run.id, ids: must }} /> : null}
          <Copy label="Copy the open findings as Markdown" text={() => reviewMarkdown(reviewed, run)} />
        </div>
      ) : null}
    </div>
  );
}

function Tally({ run }: { run: Run }) {
  return (
    <table className="prm-tally">
      <thead>
        <tr>
          <th scope="col">Model</th>
          <th scope="col">Found</th>
          <th scope="col">Must fix</th>
          <th scope="col">Only this one</th>
          <th scope="col">Of those, disputed</th>
        </tr>
      </thead>
      <tbody>
        {tally(run).map((one) => (
          <tr key={one.model}>
            <th scope="row">{modelName(one.model)}</th>
            <td>{one.found}</td>
            <td>{one.must}</td>
            <td>{one.alone}</td>
            <td>{one.disputed}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface CardProps {
  readonly finding: Finding;
  readonly run: Run;
  readonly repository: string;
  readonly busy: boolean;
  readonly fixable: boolean;
  readonly onSettle: (as: "fixed" | "dismissed" | null) => void;
  /** Whether it goes with the others. Undefined: there is nothing to choose. */
  readonly ticked: boolean | undefined;
  readonly onTick: (on: boolean) => void;
  readonly onPost: (() => void) | undefined;
  /** What would be posted, while the user looks at it. */
  readonly children: ReactNode;
}
function Card({ finding, run, repository, busy, fixable, onSettle, ticked, onTick, onPost, children }: CardProps) {
  const lead = leading(finding);
  const others = finding.said.filter((one) => one !== lead);
  const severity = severityOf(finding);
  const done = finding.settled !== null;
  return (
    <li className="prm-finding" data-severity={severity} data-done={done || undefined}>
      <header>
        <span className="prm-tag" data-severity={severity}>
          {SEVERITY_WORDS[severity]}
        </span>
        <span className="prm-tag" data-tone={lead.topic === "security" ? "problem" : undefined}>
          {TOPIC_WORDS[lead.topic]}
        </span>
        {isDisputed(finding) ? <span className="prm-tag">Disputed</span> : null}
        {done ? <span className="prm-tag">{finding.settled!.as === "fixed" ? "Fixed" : "Not a problem"}</span> : <FixNote id={finding.id} />}
        {finding.posted === undefined ? null : (
          <a className="prm-tag" href={finding.posted.url} target="_blank" rel="noreferrer">
            On GitHub
          </a>
        )}
        {ticked === undefined ? null : (
          <label className="prm-tick">
            <input type="checkbox" checked={ticked} onChange={(event) => onTick(event.target.checked)} aria-label={`Post “${lead.title}”`} />
            Post
          </label>
        )}
      </header>
      <h5>{drawn(lead.title)}</h5>
      <a href={lineLink(repository, run.head, finding.path, finding.line)} target="_blank" rel="noreferrer">
        {finding.path}, line {finding.line}
      </a>
      <pre>{finding.quote}</pre>
      <p>{drawn(lead.why)}</p>
      {lead.fix === "" ? null : (
        <p>
          <strong>Suggested.</strong> {drawn(lead.fix)}
        </p>
      )}
      {others.length + finding.votes.length === 0 ? null : (
        <ul className="prm-said">
          {others.map((one) => (
            <li key={one.model}>
              <strong>{modelName(one.model)}</strong> found it too{one.severity === lead.severity ? "" : `, as “${SEVERITY_WORDS[one.severity].toLowerCase()}”`}: {drawn(one.title)}. {drawn(one.why)}
            </li>
          ))}
          {finding.votes.map((vote) => (
            <li key={vote.model} data-says={vote.says}>
              <strong>{modelName(vote.model)}</strong> {finding.said.some((one) => one.model === vote.model) ? `checked it again and ${{ agrees: "stands by it", disagrees: "takes it back", unsure: "can’t tell" }[vote.says]}` : `checked it and ${VOTE_WORDS[vote.says]}`}: {drawn(vote.why)}
            </li>
          ))}
        </ul>
      )}
      <div className="prm-buttons">
        {done ? (
          <Button disabled={busy} onClick={() => onSettle(null)}>
            Open again
          </Button>
        ) : (
          <>
            {fixable ? <FixButton what={{ run: run.id, ids: [finding.id] }} /> : null}
            <Button disabled={busy} onClick={() => onSettle("fixed")}>
              Fixed
            </Button>
            <Button disabled={busy} onClick={() => onSettle("dismissed")}>
              Not a problem
            </Button>
            {onPost !== undefined && finding.posted === undefined ? (
              <Button disabled={busy} onClick={onPost}>
                Post on GitHub
              </Button>
            ) : null}
          </>
        )}
        <Copy label="Copy" text={() => findingMarkdown(finding, repository, run.head)} />
      </div>
      {children}
    </li>
  );
}

/** Copies, or shows the text to copy by hand where the browser doesn't allow it. */
function Copy({ label, text }: { label: string; text: () => string }) {
  const [state, setState] = useState<"copied" | { text: string }>();
  const copy = async () => {
    const all = text();
    try {
      await navigator.clipboard.writeText(all);
      setState("copied");
    } catch {
      setState({ text: all });
    }
  };
  return (
    <>
      <Button look="quiet" onClick={() => void copy()}>
        {state === "copied" ? "Copied" : label}
      </Button>
      {typeof state === "object" ? (
        <label className="prm-byhand">
          This browser didn’t allow copying. Copy it from here:
          <textarea className="wsp-field" readOnly rows={8} value={state.text} onFocus={(event) => event.target.select()} />
        </label>
      ) : null}
    </>
  );
}
