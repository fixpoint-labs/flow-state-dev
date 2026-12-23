/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { useList } from "./api";
import { Launch } from "./shared/parts";
import type { Line } from "./rules";

function lineFor(reviews: readonly Line[]): string {
  const open = reviews.filter((one) => one.approved !== one.version);
  const ready = open.filter((one) => one.answers + one.unasked > 0 && !one.waiting);
  if (open.some((one) => one.trouble)) return "A round failed";
  if (ready.length === 1) return `Version ${ready[0]!.version} is ready`;
  if (ready.length > 1) return `${ready.length} versions are ready`;
  if (open.some((one) => one.waiting)) return "Writing a version";
  if (open.some((one) => one.drafts > 0)) return "Comments not sent";
  return open.length === 0 ? "Nothing to review" : `${open.length} in review`;
}
export default function LaunchEntry() {
  const { reviews } = useList();
  return <Launch name="Draft Review" line={reviews === undefined ? "" : lineFor(reviews)} />;
}
