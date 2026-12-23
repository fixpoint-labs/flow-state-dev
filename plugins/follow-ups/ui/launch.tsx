/** The sidebar row that opens Follow-ups (`teammates.sectionItems`). */
import { Launch } from "./shared/parts";
import { useBook, useToday } from "./api";
import { inShort } from "./rules";

export default function LaunchEntry() {
  const { value } = useBook();
  const today = useToday();
  return <Launch name="Follow-ups" line={value === undefined || (value.notes.length === 0 && value.promises.length === 0) ? "Promises from meetings" : value.sample ? "Sample" : inShort(value, Date.now(), today)} />;
}
