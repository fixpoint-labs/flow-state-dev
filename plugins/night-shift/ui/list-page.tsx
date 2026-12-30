/** The job list in the main content area. The open job is in the page's address, so a reload and Back land on it. */
import type { WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { Jobs } from "./jobs";

export default function ListPage({ item, openPage, openTask }: WorkstationPageProps) {
  return (
    <div className="ns-page">
      <Jobs openTask={openTask} item={item} onOpen={(id) => openPage("night-shift", id)} />
    </div>
  );
}
