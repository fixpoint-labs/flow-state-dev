/** The report in the main content area (`teammates.pages`). The address names the week. */
import type { Links } from "./shared/page";
import { Reports } from "./reports";

export default function MainPage({ item, openPage, openTask }: Links & { readonly item?: string }) {
  return (
    <div className="wk-page">
      <Reports week={item} onWeek={(week) => openPage("weekly-report", week)} openTask={openTask} />
    </div>
  );
}
