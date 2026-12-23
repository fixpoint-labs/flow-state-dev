/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import "./night-shift.css";
import { useNightRead, useSeen } from "./api";
import type { ReactNode } from "react";
import { isMoving, type Night, NO_NIGHT } from "./rules";

/** At most four words: what is in the tray, how far the night is, or what it wants. */
function useLine(night: Night): ReactNode {
  const { seen } = useSeen(night);
  const many = seen.length;
  if (many === 0) return "Tray is empty";
  if (night.startedAt === null) return many === 1 ? "1 job in the tray" : `${many} in the tray`;
  const need = seen.filter((one) => one.is === "needs").length;
  if (need > 0) return <mark className="ns-chip">{need === 1 ? "1 needs you" : `${need} need you`}</mark>;
  const unsent = seen.filter((one) => one.is === "unsent").length;
  const moving = seen.filter((one) => isMoving(one.is)).length;
  if (moving > 0) return `${many - moving - unsent} of ${many} finished`;
  const done = seen.filter((one) => one.is === "done").length;
  return done === many ? "All done" : `${done} of ${many} done`;
}

export default function LaunchEntry() {
  const { value } = useNightRead();
  return <Launch name="Night Shift" line={useLine(value ?? NO_NIGHT)} />;
}
