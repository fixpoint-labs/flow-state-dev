/** One line in the sidebar's team, only while a job waits for the user (`workstation.sectionItems`). */
import { useListRead, useSeen } from "./api";
import { PluginIcon } from "./icon";
import { NO_JOBS } from "./rules";
import "./night-shift.css";

export default function Waits() {
  const { value } = useListRead();
  const { seen } = useSeen(value ?? NO_JOBS);
  const need = seen.filter((one) => one.is === "needs").length;
  if (need === 0) return null;
  return (
    <a className="ns-waits" href="?page=night-shift">
      <PluginIcon size={34} />
      <span>
        Job List
        <mark className="ns-chip">{need === 1 ? "1 needs you" : `${need} need you`}</mark>
      </span>
    </a>
  );
}
