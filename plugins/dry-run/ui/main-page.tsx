/** Dry Run as a page in the main content area, where Teammates has pages. */
import type { Links } from "./shared/page";
import { Planner } from "./planner";

export default function MainPage(links: Links) {
  return (
    <div className="dr-page">
      <Planner {...links} />
    </div>
  );
}
