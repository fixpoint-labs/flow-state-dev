/** The issues the user pinned, as they are in Linear now, in Linear Assistant's panel (`workstation.panelTabs`). */
import type { PinnedValue, Shown } from "./api";
import { IssueLine, Pin } from "./cards";
import { Panel, useAsked } from "./panel";

export default function PinnedPanel() {
  return <Panel>{(shown) => (shown.pins.length === 0 ? <p className="lin-soft">Nothing is pinned yet. Press the star on an issue, in a conversation or under Recent issues, to keep it here.</p> : <Pinned shown={shown} />)}</Panel>;
}

function Pinned({ shown: { pins, changes } }: { shown: Shown }) {
  const { value, problem, foot } = useAsked<PinnedValue>("pinned", { ids: pins.map((one) => one.id) }, changes.map((one) => one.id + one.outcome).join());
  return (
    <>
      {problem}
      <ul className="lin-lines">
        {pins.map((pin) => {
          const found = value?.issues.find((one) => one.id === pin.id);
          // Pinned under the number it had then, so that is the one its star takes away.
          if (found?.issue && found.issue.id === pin.id) return <IssueLine key={pin.id} row={found.issue} pin />;
          return (
            <li key={pin.id} className="lin-issue" data-pin="true">
              <p className="lin-plain">
                <span className="lin-id">{pin.id}</span> {pin.title}
                {found === undefined ? null : <span className="lin-soft"> · {found.issue === null ? "Linear no longer has it" : `now ${found.issue.id}`}</span>}
              </p>
              <Pin row={pin} />
            </li>
          );
        })}
      </ul>
      {foot}
    </>
  );
}
