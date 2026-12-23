/** Budget Keeper in a sheet (`teammates.sheets`), where Teammates has no pages. */
import { useState } from "react";
import { BudgetKeeper } from "./budget-keeper";
import { type Links, useStartAtTop } from "./shared/page";

export default function MainSheet({ openTask }: Links) {
  const [item, setItem] = useState<string>();
  return (
    <div ref={useStartAtTop()}>
      <BudgetKeeper openTask={openTask} item={item} onOpen={setItem} />
    </div>
  );
}
