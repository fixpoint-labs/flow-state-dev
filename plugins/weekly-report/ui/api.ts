/** What the page reads and asks of the plugin's flow. */
import { useEffect, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";
import type { Report, Shelf } from "./rules";
import { errorText, useLive, usePageClient, useRun } from "./shared/page";

const FLOW = "weekly-report";
export const useShelf = () => useLive<Shelf>(FLOW, "shelf");
export const useReport = (repository: string, week: string) => useLive<Report | null>(FLOW, "report", { repository, week });

/** The same for the list, which stays drawn while another one is shown: then it asks twice a minute. */
export function useShelfBeside(seen: boolean): { value: Shelf | undefined; failed: boolean } {
  const { value, stale } = useView(viewRef(FLOW, "shelf"), {} as never, { client: usePageClient(), pollIntervalMs: seen ? 2_000 : 30_000 });
  return { value: value as Shelf | undefined, failed: stale };
}
/** The time, moving on for a screen left open. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Run an action that may refuse. `problem` is why the last one gave nothing. */
export function useAsk() {
  const run = useRun(FLOW);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const ask = async (action: "make" | "choose", input: Record<string, unknown>): Promise<boolean> => {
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
  };
  return { ask, busy, problem };
}

/** The repository of the folder Teammates works in: undefined while it is looked for, null when it has none. */
export function useOwnRepository(): string | null | undefined {
  const client = usePageClient();
  const run = useRun(FLOW);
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
