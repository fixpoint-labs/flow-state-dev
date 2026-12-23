/** The sidebar row that opens the room (`teammates.sectionItems`). */
import { useLive } from "./shared/page";
import { Launch } from "./shared/parts";
import { useTasks } from "./api";
import { cardsOf } from "./cards";
import { type Room, type Rooms, score } from "./rules";

export default function LaunchEntry() {
  const { value } = useLive<Rooms>("war-room", "show");
  const room = value?.rooms.find((one) => one.closedAt === null);
  return room === undefined ? <Launch name="War Room" line="Say what’s broken" /> : <Open room={room} rooms={value!.rooms} />;
}

/** The row stays up as long as the app does, so tasks are read only while a room is open. */
function Open({ room, rooms }: { room: Room; rooms: readonly Room[] }) {
  const tasks = useTasks();
  const asks = cardsOf(room, rooms, tasks).some((card) => card.state === "asks");
  return <Launch name="War Room" line={asks ? "Needs your answer" : score(room)} />;
}
