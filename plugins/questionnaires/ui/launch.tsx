/** The sidebar row (`teammates.sectionItems`), with what waits on the user in a few words. */
import { useWaiting } from "./api";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const { value } = useWaiting();
  const left = value?.open.reduce((sum, one) => sum + one.left, 0) ?? 0;
  const line = value === undefined ? "" : value.moved > 0 ? `${value.moved} sent, since changed` : left > 0 ? `${left} left to answer` : value.review > 0 ? `${value.review} due for review` : value.empty ? "Nothing loaded yet" : "Nothing waiting";
  return <Launch name="Questionnaires" line={line} />;
}
