/** Artifacts across the main area: the list, or the one the address names (`teammates.pages`). */
import { Artifacts } from "./main";
import type { MainScreenLinks } from "./shared/main-screen";
import type { Links } from "./shared/page";

const KEY = "artifacts";
export default function MainPage({ item, ...links }: Links & MainScreenLinks & { item?: string }) {
  const { openPage } = links;
  return (
    <div className="af-page">
      <Artifacts {...links} page open={item} onOpen={(id) => openPage?.(KEY, id)} />
    </div>
  );
}
