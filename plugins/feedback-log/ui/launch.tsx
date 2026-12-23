/** The sidebar row that opens the log (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { many, useShown } from "./api";

export default function LaunchEntry() {
  const { value } = useShown();
  const reading = value?.sources.some((one) => one.state === "reading" && !one.stopped);
  const line = value === undefined ? "" : reading ? "Reading" : value.review.count > 0 ? `${value.review.count} to review` : value.themes.length > 0 ? many(value.themes.length, "theme") : "Nothing yet";
  return <Launch name="Feedback Log" line={line} />;
}
