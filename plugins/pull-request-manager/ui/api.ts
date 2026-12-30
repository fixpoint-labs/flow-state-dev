/** What the screens read and ask of the plugin's flow. */
import { useCallback, useEffect, useRef, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { errorText, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import { type Board, isDue, type Reviewed } from "./rules";

export const PAGE = "pull-request-manager";
/** `everyMs`: how often it is read when Workstation doesn't say by itself that it changed. */
export const useBoard = (everyMs?: number) => useLive<Board>(PAGE, "board", {}, { every: everyMs });
export const useReviewed = (n: number) => useLive<Reviewed | null>(PAGE, "pull", { n });

/** The time, moving on for a screen left open. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Run an action that may refuse. `problem` is why the last one gave nothing. */
export function useAct() {
  const run = useRun(PAGE);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const act = useCallback(
    async (action: string, input: Record<string, unknown> = {}): Promise<boolean> => {
      setBusy(true);
      setProblem(undefined);
      try {
        const { refused } = await run<{ refused?: string }>(action, input);
        setProblem(refused);
        return refused === undefined;
      } catch (error) {
        setProblem(errorText(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [run],
  );
  return { act, busy, problem };
}

/** Reads GitHub again whenever the last read is a while ago and the page is in view. What went wrong is on the board. */
export function useFreshBoard(board: Board | undefined, now: number): void {
  const run = useRun(PAGE);
  const asked = useRef(0);
  useEffect(() => {
    if (board === undefined || document.visibilityState === "hidden" || !isDue(board, now) || now - asked.current < 30_000) return;
    asked.current = now;
    void run("refresh").catch(() => undefined);
  }, [board, now, run]);
}

export interface Looked {
  readonly body: string;
  readonly files: readonly { readonly path: string; readonly status: string; readonly added: number; readonly removed: number }[];
  readonly more: boolean;
}
/** The description and files of pull request `n` at version `head`. */
export function useLook(n: number, head: string | undefined): { looked: Looked | undefined; problem: string | undefined; retry: () => void } {
  const run = useRun(PAGE);
  const [looked, setLooked] = useState<Looked>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let gone = false;
    setProblem(undefined);
    run<Looked & { refused?: string }>("look", { n }).then(
      (answer) => gone || (answer.refused === undefined ? setLooked(answer) : setProblem(answer.refused)),
      (error: unknown) => gone || setProblem(errorText(error)),
    );
    return () => {
      gone = true;
    };
  }, [run, n, head, tries]);
  return { looked, problem, retry: () => setTries((now) => now + 1) };
}

export interface Enabled {
  readonly id: string;
  readonly available: boolean;
  readonly reason?: string;
  /** The account that serves it. */
  readonly via?: string;
}
/** The models enabled in Settings, and the team's own. Undefined until both are known. */
export function useModels(): { models: readonly Enabled[]; team: string | null } | undefined {
  // The app's one list, the same that Settings and a teammate's form pick from.
  const { value } = useLive<{ models: readonly Enabled[] }>("lab-context", "context");
  const run = useRun(PAGE);
  const [team, setTeam] = useState<string | null>();
  useEffect(() => {
    let gone = false;
    run<{ model: string | null }>("team").then(({ model }) => gone || setTeam(model), () => gone || setTeam(null));
    return () => {
      gone = true;
    };
  }, [run]);
  return value === undefined || team === undefined ? undefined : { models: value.models, team };
}

/** The repository of the folder Workstation works in: undefined while it is looked for, null when it has none. */
export function useOwnRepository(): string | null | undefined {
  const client = useClient();
  const run = useRun(PAGE);
  const [found, setFound] = useState<string | null>();
  useEffect(() => {
    let gone = false;
    const look = async () => {
      const { folder } = (await client.view(viewRef("lab-context", "context"), {} as never)).value as { folder: string | null };
      return folder === null ? null : (await run<{ repository: string | null }>("find", { folder })).repository;
    };
    // Not found is no fault: the user types it.
    void look().then((one) => gone || setFound(one), () => gone || setFound(null));
    return () => {
      gone = true;
    };
  }, [client, run]);
  return found;
}
