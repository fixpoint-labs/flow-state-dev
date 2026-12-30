/** Dry Run as a page in the main content area. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { Planner } from "./planner";

export default function MainPage(links: WorkstationLinks) {
  return (
    <div className="dr-page">
      <Planner {...links} />
    </div>
  );
}
