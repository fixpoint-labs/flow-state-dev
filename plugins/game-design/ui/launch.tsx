/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { useGames } from "./api";
import { headline } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  return <Launch name="Game Design" line={headline(useGames().value?.games ?? [])} />;
}
