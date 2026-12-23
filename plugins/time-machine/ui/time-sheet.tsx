/** Time Machine as a sheet (`teammates.sheets`), for a Teammates without pages. */
import type { Openers } from "./shared/page";
import { Screen } from "./screen";

export default function TimeSheet({ openTask }: Openers) {
  return <Screen sheet openTask={openTask} />;
}
