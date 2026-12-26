/** The sidebar row that opens the register (`teammates.sectionItems`). */
import { useMemo } from "react";
import { useShown } from "./api";
import { stand, waitingFor } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const { value } = useShown(10_000);
  const line = useMemo(() => {
    if (value === undefined) return "";
    const { register, seen, running } = value;
    if (running) return "Reading your code";
    if (register.review === null) return "Not reviewed yet";
    const all = register.findings.map((finding) => stand(finding, seen[finding.id]));
    const again = all.filter((one) => one.again !== null).length;
    if (again > 0) return `${again} to test again`;
    const open = waitingFor(all);
    return open === 0 ? "Nothing open" : `${open} open`;
  }, [value]);
  return <Launch name="Security Review" line={line} />;
}
