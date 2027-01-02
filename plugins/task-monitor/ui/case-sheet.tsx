/** One finding in full, in the sheet beside a conversation (`workstation.sheets`). */
import { Button, Loading, Problem, Screen, type WorkstationSheetProps } from "@flow-state-dev/workstation/plugin-ui";
import { useNames, useShown } from "./api";
import { FindingView } from "./finding";
import "./task-monitor.css";

export default function CaseSheet({ item, openPage, openTask, openTeammate }: WorkstationSheetProps) {
  const { value: state, answered, failed, refresh } = useShown();
  const names = useNames();
  const one = state?.cases.find((each) => each.id === item);
  return (
    <Screen accent="coral" className="tkm-root">
      {/* The list can be from before this was written, so only a fresh one says that it's gone. */}
      {state === undefined || (one === undefined && (!answered || failed !== undefined)) ? (
        failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>
      ) : one === undefined ? (
        <p className="tkm-quiet">This one was deleted.</p>
      ) : (
        <>
          <FindingView one={one} fix={state.fixes.find((fix) => fix.caseId === one.id)} name={names(one.worker)} sample={state.sample} refresh={refresh} onAsked={() => openPage("task-monitor", one.id)} openTask={openTask} openTeammate={openTeammate} />
          <div className="tkm-actions">
            <Button look="quiet" onClick={() => openPage("task-monitor", one.id)}>
              See it in Task Monitor
            </Button>
          </div>
        </>
      )}
    </Screen>
  );
}
