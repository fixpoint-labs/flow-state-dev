/** What the tabs in Board Relay's panel and the sheet share: their frame, how to sign in, and how a read is told. */
import type { ReactNode } from "react";
import { Loading, Problem, Screen, useAnswer } from "@flow-state-dev/workstation/plugin-ui";
import { FLOW, useShown, type Shown } from "./api";
import "./board.css";

export function Panel({ children }: { children: (shown: Shown, refresh: () => void) => ReactNode }) {
  const { value, failed, refresh } = useShown();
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
    <p>
      Open <b>Plugins</b> at the bottom of the left bar, then <b>Vercel Board</b>, and press <b>Sign in to Vercel Board</b>. On Vercel&apos;s page, choose the team whose board you want.
    </p>
  </>
);

/** What the plugin's action answers, with how it is told: nothing read yet, a read that failed, and a foot that says when it was read. */
export function useAsked<T>(action: string, input: Record<string, unknown> = {}, when = "") {
  const { value, failed, busy, at, again } = useAnswer<T>(FLOW, action, input, { when, staleAfter: 30_000 });
  return {
    value,
    again,
    waiting: value === undefined && failed === undefined,
    problem: failed === undefined ? null : <Problem onRetry={again}>{failed}</Problem>,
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
