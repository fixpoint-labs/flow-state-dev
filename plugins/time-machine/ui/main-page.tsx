/** Time Machine as a page in the main area (`teammates.pages`). While "How it stood" is shown, its day is in the address once the handle rests, so a reload, Back and a link land on it. */
import { mainScreenOpener, type MainScreenLinks } from "./shared/main-screen";
import type { Openers } from "./shared/page";
import { Screen } from "./screen";

export default function MainPage({ item, openTask, ...links }: { item?: string } & MainScreenLinks & Openers) {
  const day = Number(item);
  const open = mainScreenOpener(links, "time-machine");
  return (
    <div className="tm-page">
      <Screen day={item !== undefined && Number.isFinite(day) ? day : undefined} onDay={(at) => open?.(at === undefined ? undefined : String(at))} openTask={openTask} />
    </div>
  );
}
