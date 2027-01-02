/** Artifacts across the main area: the list, or the one the address names (`workstation.pages`). */
import type { WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { Artifacts } from "./main";

export default function MainPage({ item, ...links }: WorkstationPageProps) {
  return (
    <div className="af-page">
      <Artifacts {...links} open={item} onOpen={(id) => links.openPage("artifacts", id)} />
    </div>
  );
}
