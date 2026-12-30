/** Budget Keeper's page in the main area (`workstation.pages`). The open comparison is in the address, so a reload, Back and a link land on it. */
import { BudgetKeeper } from "./budget-keeper";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, openTask }: Links & { item?: string; openPage: (key: string, item?: string) => void }) {
  return (
    <div className="bk-page">
      <BudgetKeeper openTask={openTask} item={item} onOpen={(next) => openPage("budget-keeper", next)} />
    </div>
  );
}
