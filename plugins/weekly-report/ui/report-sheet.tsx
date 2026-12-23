/** The report in a sheet (`teammates.sheets`), for a Teammates without pages. */
import type { Links } from "./shared/page";
import { useState } from "react";
import { Reports } from "./reports";

export default function ReportSheet({ openTask }: Links) {
  const [week, setWeek] = useState<string>();
  return <Reports week={week} onWeek={setWeek} openTask={openTask} inSheet />;
}
