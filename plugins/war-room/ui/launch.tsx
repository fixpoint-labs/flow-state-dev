/** The sidebar row that opens the room (`teammates.sectionItems`). */
import { useLive } from "./shared/page";
import { Launch } from "./shared/parts";
import { useTasks } from "./api";
import { cardsOf } from "./cards";
import { type Rooms, score } from "./rules";

export default function LaunchEntry() {
  const { value } = useLive<Rooms>("war-room", "show");
  const tasks = useTasks();
  const room = value?.rooms.find((one) => one.closedAt === null);
  const asks = room !== undefined && cardsOf(room, value!.rooms, tasks).some((card) => card.state === "asks");
  return <Launch name="War Room" line={room === undefined ? "Say what’s broken" : asks ? "Needs your answer" : score(room)} />;
}
