/** Time Machine's page (`workstation.pages`). While "How it stood" is shown, its day is in the address once the handle rests, so a reload, Back and a link land on it. */
import type { Openers } from "./shared/page";
import { Screen } from "./screen";

export default function MainPage({ item, openPage, openTask }: { item?: string; openPage: (key: string, item?: string) => void } & Openers) {
  const day = Number(item);
  return (
    <div className="tm-page">
      <Screen day={item !== undefined && Number.isFinite(day) ? day : undefined} onDay={(at) => openPage("time-machine", at === undefined ? undefined : String(at))} openTask={openTask} />
    </div>
  );
}
