/**
 * A teammate's coders and whether each can run on this machine, as the list
 * the conversation's notch shows open (for a teammate with none, the coding
 * agents themselves): a status dot, name and state per row, the preferred coder marked
 * (green ready, red not ready, grey for a check that got no answer), what a
 * ready one's runs sign in with (*Login*, with the account, or *API key*), a *How
 * to fix* on one that can't run that shows what to do, and Re-check, which
 * reads them again.
 *
 * Workstation's own drawing of the rows harness-manager's readiness view answers.
 * The registry's chips (`@flow-state-dev/ui/components/harness-readiness.tsx`) stay
 * as they are; this takes the same rows and the same `recheck`.
 */
import { RefreshCwIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { HARNESS_DOT, HARNESS_STATUS_WORDS, harnessCredentialWords, harnessState } from "../lib/harness";
import type { CoderChip } from "../lib/coders";
import type { HarnessReadinessChipRow, HarnessReadinessProps } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { errorText } from "@flow-state-dev/core/helpers";

/** A coder, or one of the machine's coding agents. */
type Row = HarnessReadinessChipRow | CoderChip;

/** The `data-ready` value each state is marked with. */
const READY_MARK = { ready: "true", "not-ready": "false", unknown: "unknown" } as const;

/** One row of the list, a coder or a coding agent: its dot and name, and for one that can't run, a How to fix that shows what to do. It is named for what it does: it shows the remedy, it signs in to nothing. */
function HarnessEntry({ row }: { row: Row }) {
  const state = harnessState(row);
  const why = [row.reason, row.remedy].filter(Boolean).join(". ");
  const credential = harnessCredentialWords(row);
  return (
    <span
      data-harness={row.harness}
      data-coder={"coder" in row ? row.coder : undefined}
      data-ready={READY_MARK[state]}
      title={row.ready ? `${row.label} is ready` : row.unanswered ? `${row.label}: the check got no answer` : why}
      className="relative flex items-center gap-2 rounded-md px-2 py-1.5 text-xs"
    >
      <span aria-hidden className={["size-1.5 shrink-0 rounded-full", HARNESS_DOT[state]].join(" ")} />
      {/* The name on one line, and under it what a run signs in with; the state stays beside the two. */}
      <span className="flex min-w-0 flex-col">
        <span className="whitespace-nowrap text-foreground">{row.label}</span>
        {credential === undefined ? null : (
          <span data-credential={row.credential} title={credential} className="truncate text-xs text-text-3">
            {credential}
          </span>
        )}
      </span>
      {"coder" in row && row.preferred ? <span className="shrink-0 rounded-full border border-border px-1.5 leading-[18px] text-text-2">Preferred</span> : null}
      <span aria-hidden className="ml-auto shrink-0 pl-2 text-text-3">
        {HARNESS_STATUS_WORDS[state]}
      </span>
      {/* The remedy stays in the text for a screen reader; How to fix shows it to everyone else. */}
      {row.ready ? null : <span className="sr-only">: {why || (row.unanswered ? "the check got no answer" : "not ready")}</span>}
      {/* A popover: How to fix again, Escape, or a click outside closes it, and focus goes back to How to fix. */}
      {row.ready || row.unanswered || why === "" ? null : (
        <Popover.Root>
          <Popover.Trigger className={LINK}>How to fix</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              side="bottom"
              align="start"
              sideOffset={6}
              aria-label={`How to fix ${row.label}`}
              className="z-50 w-max max-w-72 rounded-sm border border-border-strong bg-popover px-2.5 py-1.5 text-xs text-text-2 shadow-lg"
            >
              {why}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </span>
  );
}

const LINK = "rounded-sm font-medium text-brand hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const RECHECK =
  "mt-1 flex w-full items-center gap-2 rounded-md border-t border-border px-2 py-1.5 text-xs text-text-2 hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";

/** The list, named `label`: each row on its own line, then Re-check. */
export function HarnessesPill({ label = "Coding agents", rows, recheck, className }: Omit<HarnessReadinessProps, "rows"> & { label?: string; rows: readonly Row[] | undefined }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const press = async () => {
    if (recheck === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      await recheck();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <div role="group" aria-label={label} className="flex flex-col">
        {rows === undefined ? (
          <span className="px-2 py-1.5 text-xs text-text-2">Checking…</span>
        ) : (
          rows.map((row) => <HarnessEntry key={"coder" in row ? row.coder : row.harness} row={row} />)
        )}
        {recheck === undefined ? null : (
          <button type="button" aria-label="Re-check coding agents" className={RECHECK} disabled={busy || rows === undefined} onClick={() => void press()}>
            <RefreshCwIcon aria-hidden className={["size-3.5", busy ? "animate-spin" : ""].join(" ")} />
            Re-check
          </button>
        )}
      </div>
      {error === undefined ? null : (
        <span role="alert" className="px-2 py-1 text-xs text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
