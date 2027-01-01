/** What the three tabs in Linear Assistant's panel share: their frame, and how to add the key. */
import type { ReactNode } from "react";
import { Loading, Problem, Screen, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import { useShown, type Row, type Shown } from "./api";
import { Again, clock, IssueWords, Pin } from "./cards";
import { useAsk } from "./use-ask";
import "./linear.css";

/** A tab, once the plugin's own record is read. `needsKey`: it has nothing to show without one. */
export function Panel({ needsKey = true, children }: { needsKey?: boolean; children: (shown: Shown) => ReactNode }) {
  const { value, failed, refresh } = useShown();
  return (
    <Screen accent="iris" className="lin-card lin-panel">
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? failed === undefined ? <Loading /> : null : needsKey && !value.hasKey ? <AddKey /> : children(value)}
    </Screen>
  );
}

function AddKey() {
  return (
    <>
      <p>Linear Assistant works with your own Linear account. It needs a key first, which is sent to mcp.linear.app and nowhere else.</p>
      <ol className="lin-steps">
        <li>
          In Linear, open Settings, then <b>Security &amp; access</b>, and make a personal API key. With a read-only key, nothing here can change Linear.
        </li>
        <li>
          In Workstation, open <b>Plugins</b> at the bottom of the left bar, then <b>Linear</b>, and add the key.
        </li>
        <li>Restart Workstation.</li>
      </ol>
    </>
  );
}

/** What the plugin's action answers, with how it is told: nothing read yet, a read that failed, and when it was read. `when`: read again once it changes. */
export function useAsked<T>(action: string, input: Record<string, unknown>, when?: string) {
  const { value, failed, busy, at, again } = useAsk<T>("linear", action, input, { when });
  return {
    value,
    waiting: value === undefined && failed === undefined,
    problem: failed === undefined ? null : <Problem onRetry={again}>{failed}</Problem>,
    button: (
      <button type="button" className="lin-tool" data-busy={busy} disabled={busy} onClick={again} aria-label="Read it from Linear again" title="Read it from Linear again">
        <Again />
      </button>
    ),
    read: at === undefined ? null : `Read from Linear at ${clock(at)}`,
  };
}

/** One issue of a tab's list: a card that opens it in the sheet, with its star over the card's corner. */
export function IssueItem({ row, without, SheetItem }: { row: Row; without?: "assignee"; SheetItem: WorkstationPanelTabProps["SheetItem"] }) {
  return (
    <li className="lin-pinnable">
      <SheetItem sheet="linear-issue" item={row.id}>
        <IssueWords row={row} without={without} />
      </SheetItem>
      <Pin row={row} />
    </li>
  );
}
