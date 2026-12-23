/** One line in the sidebar's team, only while a job waits for the user (`teammates.sectionItems`). Where Teammates has pages; elsewhere `launch.tsx` says it. */
import { Launch } from "./shared/parts";
import "./night-shift.css";
import { useListRead, useSeen } from "./api";
import { NO_JOBS } from "./rules";

export default function Waits() {
  const { value } = useListRead();
  const { seen } = useSeen(value ?? NO_JOBS);
  const need = seen.filter((one) => one.is === "needs").length;
  if (need === 0) return null;
  return (
    <a className="ns-waits" href="?page=night-shift">
      <Launch name="Job List" line={<mark className="ns-chip">{need === 1 ? "1 needs you" : `${need} need you`}</mark>} />
    </a>
  );
}
