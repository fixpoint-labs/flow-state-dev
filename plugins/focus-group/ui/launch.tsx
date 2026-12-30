/** The sidebar row that opens the record (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useLive } from "./shared/page";
import { type Desk, toTell } from "./rules";

export default function LaunchEntry() {
  const desk = useLive<Desk>("focus-group", "desk").value;
  const tell = desk === undefined ? 0 : toTell(desk).length;
  const open = desk?.requests.filter((one) => one.status === "open").length ?? 0;
  return <Launch name="Focus Group" line={tell > 0 ? `${tell} to tell` : open > 0 ? `${open} open ${open === 1 ? "request" : "requests"}` : "Customer requests"} />;
}
