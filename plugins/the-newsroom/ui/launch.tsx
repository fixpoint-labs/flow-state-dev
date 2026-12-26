/** The sidebar row that opens the newsroom (`teammates.sectionItems`). It is there while Teammates is open, so it also keeps the stories moving. */
import { Launch } from "./shared/parts";
import { useStories } from "./api";
import { useDriver } from "./driver";
import { DESK, inPlay, type Newsroom, owed } from "./rules";

/** The newest thing worth knowing, in a few words. */
function line(newsroom: Newsroom | undefined): string {
  const stories = newsroom?.stories ?? [];
  const running = stories.filter(inPlay);
  const stuck = running.find((one) => one.halt?.by === "desk");
  if (stuck !== undefined && stuck.place !== "done") return `${DESK[stuck.place].who} got stuck`;
  const story = running.find((one) => one.halt === null);
  if (story !== undefined && story.place !== "done") return owed(story).length > 0 ? `Sent back to ${DESK[story.place].who}` : `${DESK[story.place].who} has it`;
  return stories.length === 0 ? "Check or write a text" : stories.length === 1 ? "1 text" : `${stories.length} texts`;
}

export default function LaunchEntry() {
  const stories = useStories();
  useDriver(stories);
  return <Launch name="The Newsroom" line={line(stories.newsroom)} />;
}
