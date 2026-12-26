/** Dry Run as a sheet, where Teammates has no pages. */
import { useCallback } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Planner } from "./planner";

export default function PlanSheet(links: Links) {
  const toTop = useStartAtTop();
  // Tab goes on from here, not from the button that opened it.
  const top = useCallback(
    (node: HTMLDivElement | null) => {
      toTop(node);
      node?.focus({ preventScroll: true });
    },
    [toTop],
  );
  return (
    <div ref={top} tabIndex={-1} className="dr-sheet">
      <Planner {...links} />
    </div>
  );
}
