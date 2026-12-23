/** The sidebar's way into Runbooks (`teammates.sectionItems`). It is there while Teammates is open, so it also keeps the runs moving. */
import { useKeepMoving, useNow, useShelf } from "./api";
import { needsYou } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const { value } = useShelf();
  const now = useNow(5_000);
  useKeepMoving(value, now);
  const open = (value?.runs ?? []).filter((run) => run.ended === null);
  const yours = open.filter((run) => needsYou(run, now)).length;
  return <Launch name="Runbooks" line={yours > 0 ? `${yours} waiting for you` : open.length > 0 ? `${open.length} under way` : value?.runbooks.length ? "Nothing under way" : "Repeat work, step by step"} />;
}
