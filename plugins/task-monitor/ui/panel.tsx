/** What was found out, in the analyst's panel (`workstation.panelTabs`). One opens in the sheet beside it. */
import { Loading, Problem, Screen, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import { useLook, useNames, useShown } from "./api";
import { clock } from "./finding";
import { CAUSES } from "./rules";
import "./task-monitor.css";

export default function Panel({ SheetItem }: WorkstationPanelTabProps) {
  const { value: state, failed, refresh } = useShown();
  const names = useNames();
  // So the analyst has the newest conversations to read, as on the page.
  useLook(state, refresh);
  const cases = [...(state === undefined || state.sample ? [] : state.cases)].sort((a, b) => Number(a.settled) - Number(b.settled) || b.at - a.at);
  return (
    <Screen accent="coral" className="tkm-root">
      {state === undefined ? (
        failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>
      ) : cases.length === 0 ? (
        <p className="tkm-quiet">Nothing found out yet. Ask what went wrong in a conversation, and it shows up here.</p>
      ) : (
        <ul className="tkm-items">
          {cases.map((one) => (
            <li key={one.id}>
              <SheetItem sheet="task-monitor/case" item={one.id} label={one.finding?.summary ?? one.title}>
                <span className="tkm-item">
                  <strong>{one.finding?.summary ?? one.title}</strong>
                  <span className="tkm-quiet">
                    {one.finding === null ? (one.state === "looking" ? "Looking" : "Didn’t finish") : CAUSES[one.finding.cause]} · {names(one.worker)} · {clock(one.at)}
                    {one.settled ? " · dealt with" : ""}
                  </span>
                </span>
              </SheetItem>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
