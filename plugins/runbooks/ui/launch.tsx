/** The sidebar's way into Runbooks (`teammates.sectionItems`). It is there while Teammates is open, so it also keeps the runs moving. */
import { useKeepMoving, useNow, useShelf, useYours } from "./api";
import { dayOf, pressing } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const { value } = useShelf();
  const now = useNow(5_000);
  useKeepMoving(value, now);
  const yoursNow = useYours(value, now);
  const open = (value?.runs ?? []).filter((run) => run.ended === null);
  const yours = open.filter(yoursNow).length;
  const today = dayOf(now);
  const due = open.flatMap((run) => pressing(run, today) ?? []);
  const late = due.filter((one) => one.due < today).length;
  const first = [late > 0 ? `${late} late` : "", due.length > late ? `${due.length - late} due today` : "", yours > 0 ? `${yours} waiting for you` : ""].filter(Boolean).slice(0, 2);
  return <Launch name="Runbooks" line={first.length > 0 ? first.join(", ") : open.length > 0 ? `${open.length} under way` : value?.runbooks.length ? "Nothing under way" : "Repeat work, step by step"} />;
}
