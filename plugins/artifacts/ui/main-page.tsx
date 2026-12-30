/** Artifacts across the main area: the list, or the one the address names (`workstation.pages`). */
import { Artifacts } from "./main";
import type { Links } from "./shared/page";

export default function MainPage({ item, ...links }: Links & Required<Pick<Links, "openPage">> & { item?: string }) {
  return (
    <div className="af-page">
      <Artifacts {...links} open={item} onOpen={(id) => links.openPage("artifacts", id)} />
    </div>
  );
}
