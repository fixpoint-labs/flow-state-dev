/** What the three tabs in Linear Assistant's panel share: their frame, and how to add the key. */
import { useEffect, useState, type ReactNode } from "react";
import { errorText, Loading, Problem, Screen, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { useShown, type Shown } from "./api";
import { Again, clock } from "./cards";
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

/** What the plugin's action answers, asked when the tab opens, whenever `when` changes, and on request. The last answer stays while the next is on its way. */
export function useAsked<T extends { readonly at: number }>(action: string, input: Record<string, unknown>, when: unknown) {
  const run = useRun("linear");
  const [value, setValue] = useState<T>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [turn, setTurn] = useState(0);
  const asked = JSON.stringify(input);
  useEffect(() => {
    let left = false;
    setBusy(true);
    setProblem(undefined);
    run<T>(action, JSON.parse(asked) as Record<string, unknown>)
      .then((found) => left || setValue(found), (error: unknown) => left || setProblem(errorText(error)))
      .finally(() => left || setBusy(false));
    return () => void (left = true);
  }, [run, action, asked, when, turn]);
  const again = () => setTurn((now) => now + 1);
  return {
    value,
    waiting: value === undefined && problem === undefined,
    problem: problem === undefined ? null : <Problem onRetry={again}>{problem}</Problem>,
    foot: (
      <footer>
        {value === undefined ? null : `Read from Linear at ${clock(value.at)}`}
        <button type="button" className="lin-tool" data-busy={busy} disabled={busy} onClick={again} aria-label="Read it from Linear again" title="Read it from Linear again">
          <Again />
        </button>
      </footer>
    ),
  };
}
