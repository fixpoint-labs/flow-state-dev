/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import "./night-shift.css";
import { useListRead, useSeen } from "./api";
import type { ReactNode } from "react";
import { isMoving, type JobList, NO_JOBS } from "./rules";

/** At most four words: what waits to start, how far the jobs are, or what they want. */
function useLine(list: JobList): ReactNode {
  const { seen } = useSeen(list);
  const many = seen.length;
  if (many === 0) return "No jobs";
  if (list.startedAt === null) return `${many} ready to start`;
  const need = seen.filter((one) => one.is === "needs").length;
  if (need > 0) return <mark className="ns-chip">{need === 1 ? "1 needs you" : `${need} need you`}</mark>;
  const unsent = seen.filter((one) => one.is === "unsent").length;
  if (unsent > 0) return <mark className="ns-chip">{unsent} didn't start</mark>;
  const moving = seen.filter((one) => isMoving(one.is)).length;
  if (moving > 0) return `${many - moving} of ${many} finished`;
  const done = seen.filter((one) => one.is === "done").length;
  return done === many ? "All done" : `${done} of ${many} done`;
}

export default function LaunchEntry() {
  const { value } = useListRead();
  return <Launch name="Job List" line={useLine(value ?? NO_JOBS)} />;
}
