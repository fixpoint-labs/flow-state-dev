/** The report in a sheet (`teammates.sheets`), for a Teammates without pages. */
import type { Links } from "./shared/page";
import { useState } from "react";
import { Reports } from "./reports";

export default function ReportSheet({ item, openTask }: Links & { readonly item?: string }) {
  const [week, setWeek] = useState(item);
  return <Reports week={week} onWeek={setWeek} openTask={openTask} inSheet />;
}
