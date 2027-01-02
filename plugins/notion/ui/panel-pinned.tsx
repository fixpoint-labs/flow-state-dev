/** The pages the user pinned, in Notion Assistant's panel (`workstation.panelTabs`). */
import type { WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import { Pages, Panel } from "./panel";

export default function PinnedPanel({ SheetItem }: WorkstationPanelTabProps) {
  return <Panel>{({ pins }) => (pins.length === 0 ? <p className="ntn-soft">Nothing is pinned yet. Press the star on a page under Recent pages to keep it here. Pins stay in Workstation and change nothing in Notion.</p> : <Pages pages={pins} SheetItem={SheetItem} />)}</Panel>;
}
