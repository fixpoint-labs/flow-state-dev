/** The sidebar row that opens the group (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { nameOf } from "./people";
import { stillAnswering, waitingLongest } from "./rules";
import { useStoredGroup } from "./api";

export default function LaunchEntry() {
  const { group } = useStoredGroup();
  const [first] = waitingLongest(group);
  const line =
    group.product === ""
      ? "Six invented customers"
      : stillAnswering(group, Date.now())
        ? "Reading it now"
        : first === undefined
          ? group.shows.length === 0 ? "Ready to listen" : "Nobody is waiting"
          : first.left !== null ? `${nameOf(first.id)} walked out` : `${nameOf(first.id)} is still waiting`;
  return <Launch name="Focus Group" line={line} />;
}
