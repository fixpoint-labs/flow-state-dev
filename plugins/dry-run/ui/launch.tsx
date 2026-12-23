/** The sidebar row that opens the stage (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useLive } from "./shared/page";
import { falls, NO_PLAN, type Plan, running, unanswered } from "./rules";

export default function LaunchEntry() {
  const { value: plan = NO_PLAN } = useLive<Plan>("dry-run", "show");
  const now = Date.now();
  const [first] = falls(plan);
  const line =
    plan.phase === "none"
      ? "Act out a plan first"
      : running(plan, now)
        ? "Acting it out"
        : plan.phase !== "acting"
          ? "Couldn't read the plan"
          : first !== undefined
            ? `Stops at step ${first.index + 1}`
            : unanswered(plan, now).length > 0
              ? "Some steps unplayed"
              : "Runs to the end";
  return <Launch name="Dry Run" line={line} />;
}
