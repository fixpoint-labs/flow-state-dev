/** The sidebar row that opens the wall (`teammates.sectionItems`). */
import { useLive } from "./shared/page";
import { Launch } from "./shared/parts";
import { headline, NO_WALL, type Wall } from "./rules";

export default function LaunchEntry() {
  const { value } = useLive<{ wall: Wall }>("prototype-wall", "show");
  return <Launch name="Prototype Wall" line={headline(value?.wall ?? NO_WALL)} />;
}
