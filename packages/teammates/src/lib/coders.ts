/**
 * A teammate's coders as the page draws them: the coders the conversation can hand work to
 * (Workforce's delegates view, the list the board checks a filing against), each with whether its
 * coding agent can run here (the harness kit's readiness view) and whether it is the one the
 * teammate prefers. So what the header says is what a filing can do, never what the machine has.
 */
import { useMemo } from "react";
import { useView } from "@flow-state-dev/react";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { delegatesViewRef, type RosterEntry } from "@flow-state-dev/workforce/browser";
import { useAppClient } from "../app/provider";
import { harnessName } from "./harness-name";
import { displayName, settingOf, takesTasks } from "./roster";

/** One coder: its agent's readiness, under its own name. */
export type CoderChip = HarnessReadinessChipRow & { readonly coder: string; readonly preferred: boolean };

/** A view ref needs a flow; with no worker the read is off, so this one is never asked. */
const UNREAD = "agent";

/** Who conversation `sessionId`, which `worker` holds, can hand work to now: `list` is `undefined` until read, and with no `worker`; `stale` when the read fails. */
export function useDelegates(worker: RosterEntry | undefined, sessionId: string, workers: readonly RosterEntry[]): { list: RosterEntry[] | undefined; stale: boolean } {
  const { client, pollIntervalMs } = useAppClient();
  const ref = useMemo(() => delegatesViewRef(worker?.flow ?? UNREAD), [worker?.flow]);
  const { value: listed, stale } = useView(ref, {}, { client, sessionId, pollIntervalMs, enabled: worker !== undefined });
  const list = useMemo(() => {
    if (listed === undefined || worker === undefined) return undefined;
    const ids = new Set(listed.delegates.map((delegate) => delegate.worker));
    return workers.filter((w) => w.id !== worker.id && ids.has(w.id));
  }, [listed, workers, worker?.id]);
  return { list, stale };
}

/** A coder's name, with its coding agent's when the name doesn't say it: "Codex", "Fixer (Cursor)". */
export function coderLabel(coder: RosterEntry): string {
  const name = displayName(coder);
  const harness = settingOf(coder, "harness");
  return harness === undefined || harnessName(harness) === name ? name : `${name} (${harnessName(harness)})`;
}

/** The coders among `delegates`, each with its agent's row of `readiness`; one the view doesn't list reads as not checked. */
export function coderChips(delegates: readonly RosterEntry[], readiness: readonly HarnessReadinessChipRow[], preferred: string | undefined): CoderChip[] {
  return delegates.filter(takesTasks).map((coder) => {
    const harness = settingOf(coder, "harness") ?? "";
    const checked = readiness.find((r) => r.harness === harness) ?? { harness, ready: false, reason: null, remedy: null, unanswered: true };
    return { ...checked, label: coderLabel(coder), coder: coder.id, preferred: coder.id === preferred };
  });
}
