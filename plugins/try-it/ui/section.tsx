/** The section under a coding task's result: run the app from the task's branch, open it, stop it. */
import { useEffect, useRef, useState } from "react";
import { Announce, Button, errorText, Loading, Problem, Screen, useLive, useRun, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { addressFor, isLive, type Run, type Setup, type Step } from "./rules";
import { SetupForm } from "./setup-form";
import "./try-it.css";

interface Row {
  readonly id: string;
  readonly status: string;
  readonly harness: string | null;
  readonly result: { readonly branch: string | null } | null;
  readonly destination: { readonly workIn: string | null; readonly pullRequest: number | null } | null;
}
interface Now {
  readonly refused?: string;
  readonly setup: Setup | null;
  readonly guess: Setup;
  readonly commit: { readonly sha: string; readonly subject: string } | null;
  readonly run: Run | null;
}

const STEPS: Record<Exclude<Step, "failed">, string> = { copying: "Making a copy of the branch", installing: "Installing", starting: "Starting the app", running: "The app is running" };
/** Nothing to try: the frame Workstation draws goes too (see the CSS). */
const nothing = <span className="ti-none" />;

export default function Section({ sessionId, taskId }: WorkstationLinks & { readonly sessionId: string; readonly taskId: string }) {
  const board = useLive<readonly Row[]>("harnesses", "codingBoard", { sessionId, taskId });
  const row = board.value?.find((one) => one.id === taskId);
  const branch = row?.result?.branch ?? null;
  // Work in the user's current branch is in their own folder already.
  if (row === undefined || branch === null || row.destination?.workIn === "current-branch") return nothing;
  return <Branch key={taskId} taskId={taskId} branch={branch} known={board.answered} busy={row.status === "running" || row.status === "pending"} pullRequest={row.destination?.pullRequest ?? null} />;
}

function Branch({ taskId, branch, known, busy, pullRequest }: { taskId: string; branch: string; /** The task was read since this opened. */ known: boolean; busy: boolean; pullRequest: number | null }) {
  const now = useLive<Now>("try-it", "now", { branch });
  const act = useRun("try-it");
  const [pressed, setPressed] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [editing, setEditing] = useState(false);
  // The app and the branch aren't Workstation's records, so no change of theirs is announced: ask again.
  const { refresh } = now;
  const every = now.value?.run != null && isLive(now.value.run.step) ? 1_000 : 4_000;
  useEffect(() => {
    const timer = setInterval(refresh, every);
    return () => clearInterval(timer);
  }, [refresh, every]);

  // A press swaps what is under the keyboard: keep the keyboard in the section.
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const step = now.value?.run?.taskId === taskId ? now.value.run.step : undefined;
  useEffect(() => {
    if (moved.current && document.activeElement === document.body) box.current?.focus();
  }, [editing, step, pressed]);

  if (now.value === undefined) return <Screen accent="teal">{now.failed === undefined ? <Loading /> : <Problem onRetry={refresh}>{now.failed}</Problem>}</Screen>;
  const { setup, guess, commit, run, refused } = now.value;
  const mine = run?.taskId === taskId ? run : null;
  // A coder at work, a branch that is gone, a folder that isn't a project: there is nothing to press.
  if (mine === null && (busy || commit === null || refused !== undefined)) return nothing;
  const live = mine !== null && isLive(mine.step);
  // What shows at first can be from the last time this was open: no press acts on it until it is read again.
  const held = pressed || !known || !now.answered;
  const other = run !== null && mine === null && isLive(run.step) ? run : null;

  /** Do `work` once, and say in words what stood in its way. */
  const press = async (work: () => Promise<{ refused?: string }>): Promise<boolean> => {
    moved.current = true;
    setPressed(true);
    setProblem(undefined);
    try {
      const done = await work();
      setProblem(done.refused);
      return done.refused === undefined;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      refresh();
      setPressed(false);
    }
  };
  const tryIt = () => act<{ refused?: string }>("start", { taskId, branch, sha: commit?.sha ?? "" });
  const saved = (next: Setup) =>
    press(async () => {
      const kept = await act<{ refused?: string }>("save", { ...next });
      return kept.refused === undefined ? tryIt() : kept;
    }).then((ok) => ok && setEditing(false));

  const risk =
    pullRequest === null ? null : (
      <p className="ti-risk">
        This branch holds pull request {pullRequest}. If you don’t know who wrote it, read the changes first: running it gives its code the same access to this computer as you have.
      </p>
    );
  return (
    <Screen accent="teal">
      <div ref={box} tabIndex={-1} role="group" aria-label="Try it" className="ti-section">
        <Announce>{mine === null ? "" : mine.step === "failed" ? "The app didn’t start." : STEPS[mine.step]}</Announce>
        {now.failed === undefined ? null : <Problem onRetry={refresh}>{now.failed}</Problem>}
        {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
        {live ? (
          <Going run={mine} newer={commit !== null && commit.sha !== mine.sha ? commit.subject : undefined} held={held} onStop={() => void press(() => act("stop"))} onAgain={() => void press(tryIt)} />
        ) : editing ? (
          <>
            <p className="ti-quiet">
              Say once how this project starts, and it is kept for every task. The commands run in a fresh copy of the branch, on this computer and with your access to it, as in a terminal.
            </p>
            {risk}
            <SetupForm setup={setup ?? guess} pressed={pressed} onSave={(next) => void saved(next)} onCancel={() => setEditing(false)} />
          </>
        ) : setup === null ? (
          <>
            <p>Run the app from this branch and use the change before you accept it.</p>
            <div className="ti-row">
              <Button look="primary" disabled={held} onClick={() => setEditing(true)}>
                Set it up
              </Button>
            </div>
          </>
        ) : (
          <>
            {mine === null ? null : (
              <>
                <Problem>{mine.problem ?? "The app didn’t start."}</Problem>
                <Log text={mine.log} open />
              </>
            )}
            {risk}
            {other === null ? null : <p className="ti-quiet">Another change is running: “{other.subject}”. Trying this one stops it.</p>}
            <div className="ti-row">
              <Button look="primary" disabled={held || commit === null || busy} onClick={() => void press(tryIt)}>
                {pressed ? "Starting…" : mine === null ? "Run the app" : "Try again"}
              </Button>
              <Button look="quiet" disabled={held} onClick={() => setEditing(true)}>
                Change setup
              </Button>
            </div>
            <p className="ti-quiet">
              Runs <code>{setup.start}</code> in a fresh copy of the branch, on this computer and with your access to it, as in a terminal. The copy is deleted when you stop it.
            </p>
          </>
        )}
      </div>
    </Screen>
  );
}

function Going({ run, newer, held, onStop, onAgain }: { run: Run; newer: string | undefined; held: boolean; onStop: () => void; onAgain: () => void }) {
  const [best, ...rest] = run.pages.map((page) => ({ port: page.port, href: addressFor(window.location.hostname, page.port, page.on) }));
  return (
    <>
      <p className="ti-state" data-step={run.step}>
        <i aria-hidden="true" />
        <strong>{STEPS[run.step as keyof typeof STEPS]}</strong>
      </p>
      <p className="ti-quiet">
        <code>{run.sha.slice(0, 7)}</code> {run.subject}
      </p>
      <div className="ti-row">
        {best?.href === undefined ? null : (
          <a className="wsp-btn" data-look="primary" href={best.href} target="_blank" rel="noopener noreferrer">
            Open the app
          </a>
        )}
        {rest.map(({ port, href }) =>
          href === undefined ? null : (
            <a key={port} className="wsp-btn" href={href} target="_blank" rel="noopener noreferrer">
              Port {port}
            </a>
          ),
        )}
        <Button disabled={held} onClick={onStop}>
          Stop the app
        </Button>
      </div>
      {best !== undefined && best.href === undefined ? <p className="ti-quiet">The app opens only on the computer Workstation runs on. Open this task there.</p> : null}
      {newer === undefined ? null : (
        <p className="ti-newer">
          The branch has a newer commit: “{newer}”.{" "}
          <Button disabled={held} onClick={onAgain}>
            Run the newest
          </Button>
        </p>
      )}
      <Log text={run.log} />
      {run.step === "running" ? <p className="ti-quiet">Stop it when you are done. It stops by itself after two hours, and when Workstation closes.</p> : null}
    </>
  );
}

function Log({ text, open }: { text: string; open?: boolean }) {
  if (text.trim() === "") return null;
  // What went wrong is at the end.
  const toEnd = (box: HTMLPreElement | null) => void (box !== null && open === true && (box.scrollTop = box.scrollHeight));
  return (
    <details className="ti-log" open={open}>
      <summary>What it printed</summary>
      <pre ref={toEnd} tabIndex={0}>{text.trim()}</pre>
    </details>
  );
}
