/** The sidebar row that opens the plan (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useGivenUp } from "./api";
import { useLive } from "./shared/page";
import { NO_PLAN, openGaps, type Plan, running } from "./rules";

export default function LaunchEntry() {
  const { value: plan = NO_PLAN } = useLive<Plan>("dry-run", "show");
  useGivenUp(plan);
  return <Launch name="Dry Run" line={line(plan)} />;
}
function line(plan: Plan): string {
  if (plan.phase === "none") return "Check a plan";
  if (running(plan, Date.now())) return "Checking your plan";
  if (plan.phase !== "checked" || plan.problem !== "") return "The check didn't finish";
  const open = openGaps(plan).length;
  return open === 0 ? "Nothing left open" : `${open} left to sort out`;
}
