/** The issues the user pinned, as they are in Linear now, in Linear Assistant's panel (`workstation.panelTabs`). */
import { useEffect, useRef } from "react";
import type { WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import type { PinnedValue, Shown } from "./api";
import { Pin } from "./cards";
import { IssueItem, Panel, useAsked } from "./panel";

export default function PinnedPanel({ SheetItem }: WorkstationPanelTabProps) {
  return <Panel>{(shown) => (shown.pins.length === 0 ? <p className="lin-soft">Nothing is pinned yet. Press the star on an issue, in a conversation or under Recent issues, to keep it here.</p> : <Pinned shown={shown} SheetItem={SheetItem} />)}</Panel>;
}

function Pinned({ shown: { pins, changes }, SheetItem }: { shown: Shown; SheetItem: WorkstationPanelTabProps["SheetItem"] }) {
  const { value: answer, problem, read, button } = useAsked<PinnedValue>("pinned", { ids: pins.map((one) => one.id) }, changes.map((one) => one.id + one.outcome).join());
  // One pin more or less is another question: the others stay as they were until it is answered.
  const last = useRef(answer);
  useEffect(() => {
    last.current = answer ?? last.current;
  }, [answer]);
  const value = answer ?? last.current;
  return (
    <>
      {problem}
      <ul className="lin-items">
        {pins.map((pin) => {
          const found = value?.issues.find((one) => one.id === pin.id);
          // Pinned under the number it had then, so that is the one its star takes away.
          if (found?.issue && found.issue.id === pin.id) return <IssueItem key={pin.id} row={found.issue} SheetItem={SheetItem} />;
          return (
            <li key={pin.id} className="lin-pinnable">
              <p className="lin-plain">
                <span className="lin-id">{pin.id}</span> {pin.title}
                {found === undefined ? null : <span className="lin-soft"> · {found.issue === null ? "Linear no longer has it" : `now ${found.issue.id}`}</span>}
              </p>
              <Pin row={pin} />
            </li>
          );
        })}
      </ul>
      <footer>
        {read}
        {button}
      </footer>
    </>
  );
}
