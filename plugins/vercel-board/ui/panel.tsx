/** What the tabs in Board Relay's panel and the sheet share: their frame, how to sign in, and how a read is told. */
import { useState, type ReactNode } from "react";
import { Button, errorText, Loading, Problem, Screen, useAnswer, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { FLOW, useShown, type Shown } from "./api";
import "./board.css";

export function Panel({ children }: { children: (shown: Shown, refresh: () => void) => ReactNode }) {
  const { value: last, failed, answered, refresh } = useShown();
  // From before this tab was opened, "not signed in" and "no board" may be over: only a fresh answer says so.
  const value = answered || last?.connection ? last : undefined;
  return (
    <Screen accent="slate" className="vbd-panel">
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? failed === undefined ? <Loading /> : null : value.signedIn ? children(value, refresh) : <SignIn />}
    </Screen>
  );
}

const SignIn = () => (
  <>
    <p>Board Relay trades messages and tasks with Codex, Claude and other agents outside Workstation, over your Vercel Board. Sign in once to start.</p>
    <p>On Vercel&apos;s page, choose the team whose board you want.</p>
    <SignInButton look="primary">Sign in to Vercel</SignInButton>
  </>
);

/** To Vercel's sign-in page and back, as the button under Plugins does it. */
export function SignInButton({ look, children }: { look?: "primary"; children: ReactNode }) {
  const run = useRun("connectors");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const start = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { page } = await run<{ page: string }>("startSignIn", { connector: "vercel-board", returnTo: `${window.location.origin}${window.location.pathname}` });
      window.location.assign(page);
    } catch (error) {
      setProblem(errorText(error));
    }
    // In the desktop app the page opens in another window, and this one stays.
    setBusy(false);
  };
  return (
    <>
      {problem === undefined ? null : <Problem onClose={() => setProblem(undefined)}>{problem}</Problem>}
      <Button {...(look === undefined ? {} : { look })} disabled={busy} onClick={() => void start()}>
        {children}
      </Button>
    </>
  );
}

/** What the plugin's action answers, with how it is told: nothing read yet, a read that failed, and a foot that says when it was read. */
export function useAsked<T>(action: string, input: Record<string, unknown> = {}, when = "") {
  const { value, failed, busy, at, again } = useAnswer<T>(FLOW, action, input, { when, staleAfter: 30_000 });
  return {
    value,
    again,
    waiting: value === undefined && failed === undefined,
    problem:
      failed === undefined ? null : (
        <>
          <Problem onRetry={again}>{failed}</Problem>
          {/sign in again|didn't accept the sign-in/i.test(failed) ? <SignInButton>Sign in again</SignInButton> : null}
        </>
      ),
    foot: (
      <footer>
        {at === undefined ? null : `Read from the board at ${time(at)}`}
        <button type="button" className="vbd-again" data-busy={busy} disabled={busy} onClick={again} aria-label="Read the board again" title="Read the board again">
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11.5 7a4.5 4.5 0 1 1-1.4-3.3M11.5 1.8v2.4H9.1" />
          </svg>
        </button>
      </footer>
    ),
  };
}

export const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
export const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? time(at) : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
/** A task's state as it reads to the user. */
export const TASK: Record<string, string> = { ready: "Open task", waiting: "Task, waiting", claimed: "Task, being done", blocked: "Task, blocked", completed: "Task, done", failed: "Task, failed", canceled: "Task, canceled" };
/** Vercel keeps a mention as `@[id]`. Only an id is there to show, so its profile is, or a plain word. */
export const words = (text: string) => text.replace(/@\[vercel:user:[^\]+]*\+?([^\]]*)\]/g, (_all, profile: string) => (profile === "" ? "@teammate" : `@${profile}`));
