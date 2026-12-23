/** Budget Keeper as a page in the main area (`teammates.pages`). The open comparison is in the address, so a reload, Back and a link land on it. */
import { useEffect, useRef } from "react";
import { BudgetKeeper } from "./budget-keeper";
import type { Links } from "./shared/page";

export default function MainPage({ item, openPage, openTask }: Pick<Links, "openTask"> & { item?: string; openPage: (key: string, item?: string) => void }) {
  const top = useRef<HTMLDivElement>(null);
  // Another item is another screen, so it starts at its beginning and not where the last one was scrolled to. The braces matter: Chrome's scrollIntoView returns a promise, which React would take for a clean-up.
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
  }, [item]);
  return (
    <div className="bk-page" ref={top}>
      <BudgetKeeper openTask={openTask} item={item} onOpen={(next) => openPage("budget-keeper", next)} />
    </div>
  );
}
