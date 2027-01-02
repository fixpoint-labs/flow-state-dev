/** Budget Keeper's page in the main area (`workstation.pages`). The open comparison is in the address, so a reload, Back and a link land on it. */
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { BudgetKeeper } from "./budget-keeper";

export default function MainPage({ item, openPage, openTask }: Pick<WorkstationLinks, "openTask"> & { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="bk-page">
      <BudgetKeeper openTask={openTask} item={item} onOpen={(next) => openPage("budget-keeper", next)} />
    </div>
  );
}
