/** What the page reads and asks of the plugin's flow. */
import { useEffect, useState } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { errorText, useLive, useRun } from "@flow-state-dev/workstation/plugin-ui";
import type { Report, Shelf } from "./rules";

const FLOW = "weekly-report";
export const useShelf = () => useLive<Shelf>(FLOW, "shelf");
export const useReport = (repository: string, week: string) => useLive<Report | null>(FLOW, "report", { repository, week });

/** The same for the list, which stays drawn while another one is shown: then it asks twice a minute. */
export const useShelfBeside = (seen: boolean) => useLive<Shelf>(FLOW, "shelf", {}, { every: seen ? 2_000 : 30_000 });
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
  const ask = async (action: "make" | "choose" | "share", input: Record<string, unknown>): Promise<{ ok: boolean; artifact?: string }> => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { refused, artifact } = await run<{ refused?: string; artifact?: string }>(action, input);
      setProblem(refused);
      return { ok: refused === undefined, ...(artifact === undefined ? {} : { artifact }) };
    } catch (error) {
      setProblem(errorText(error));
      return { ok: false };
    } finally {
      setBusy(false);
    }
  };
  return { ask, busy, problem };
}

/** Whether the Artifacts plugin is there to keep a report too, and whether it still has one. */
export function useArtifacts() {
  const client = useClient();
  const [hasArtifacts, setHas] = useState(false);
  useEffect(() => {
    let gone = false;
    void client.flows().then((flows) => gone || setHas(flows.some((flow) => flow.id === "artifacts")), () => undefined);
    return () => {
      gone = true;
    };
  }, [client]);
  /** Yes when it can't be asked: its own page says what is wrong. */
  const isThere = async (id: string | null): Promise<boolean> =>
    id !== null && client.view(viewRef("artifacts", "one"), { id } as never).then(({ value }) => (value as { artifact: unknown }).artifact !== null, () => true);
  return { hasArtifacts, isThere };
}

/** The repository of the folder Workstation works in: undefined while it is looked for, null when it has none. */
export function useOwnRepository(): string | null | undefined {
  const client = useClient();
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
