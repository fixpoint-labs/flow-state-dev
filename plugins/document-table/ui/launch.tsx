/** The sidebar row that opens the plugin (`teammates.sectionItems`). */
import { useTables } from "./api";
import { count } from "./rules";
import { Launch } from "./shared/parts";

export default function LaunchEntry() {
  const tables = useTables().value?.tables.filter((table) => !table.sample) ?? [];
  const tally = tables.map((table) => count(table.questions, table.documents, Date.now()));
  const sum = (key: "reading" | "look") => tally.reduce((all, one) => all + one[key], 0);
  const line = sum("reading") > 0 ? "Reading documents" : sum("look") > 0 ? `${sum("look")} to look at` : tables.length === 0 ? "No tables yet" : tables.length === 1 ? "1 table" : `${tables.length} tables`;
  return <Launch name="Document Table" line={line} />;
}
