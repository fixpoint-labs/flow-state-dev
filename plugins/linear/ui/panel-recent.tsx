/** The issues that changed last, in Linear Assistant's panel (`workstation.panelTabs`). */
import { useState } from "react";
import { Loading, type WorkstationPanelTabProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Listed, Row, Shown } from "./api";
import { day, daysTo } from "./cards";
import { IssueItem, Panel, useAsked } from "./panel";

const MOST = 30;
const WHOSE = { mine: "Assigned to me", all: "Everyone's" } as const;
type Whose = keyof typeof WHOSE;
/** Which of the two was last chosen in this browser. */
const CHOSEN = "linear:recent";

export default function RecentPanel({ SheetItem }: WorkstationPanelTabProps) {
  return <Panel>{(shown) => <Recent shown={shown} SheetItem={SheetItem} />}</Panel>;
}

/** The days, newest first, with the issues that last changed on each. */
function byDay(rows: readonly Row[]): [string, Row[]][] {
  const days = new Map<string, Row[]>();
  for (const row of rows) {
    const date = row.updated === null ? "" : new Date(row.updated).toLocaleDateString("en-CA");
    const ago = date === "" ? undefined : daysTo(date);
    const title = ago === undefined ? "Earlier" : ago === 0 ? "Today" : ago === -1 ? "Yesterday" : day(date);
    days.set(title, [...(days.get(title) ?? []), row]);
  }
  return [...days];
}

function Recent({ shown, SheetItem }: { shown: Shown; SheetItem: WorkstationPanelTabProps["SheetItem"] }) {
  const [whose, setWhose] = useState<Whose>(() => (localStorage.getItem(CHOSEN) === "all" ? "all" : "mine"));
  const query = { view: { type: "All" }, orderBy: "updatedAt", ...(whose === "mine" ? { filter: { assignee: { $is: "current" } } } : {}) };
  // A change made here settles first as unsure, then as done: read again at each.
  const { value, waiting, problem, read, button } = useAsked<Listed>("list", { query, first: MOST }, shown.changes.map((one) => one.id + one.outcome).join());
  return (
    <>
      <label className="lin-by">
        Changed last
        <select
          value={whose}
          onChange={(event) => {
            localStorage.setItem(CHOSEN, event.target.value);
            setWhose(event.target.value as Whose);
          }}
        >
          {Object.entries(WHOSE).map(([name, title]) => (
            <option key={name} value={name}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {problem}
      {waiting ? <Loading label="Reading your issues" /> : null}
      {value?.issues.length === 0 ? <p className="lin-soft">{whose === "mine" ? "No issue is assigned to you in Linear." : "There are no issues this key can read."}</p> : null}
      {byDay(value?.issues ?? []).map(([title, rows]) => (
        <section key={title}>
          <h4>{title}</h4>
          <ul className="lin-items">
            {rows.map((row) => (
              <IssueItem key={row.id} row={row} without={whose === "mine" ? "assignee" : undefined} SheetItem={SheetItem} />
            ))}
          </ul>
        </section>
      ))}
      <footer>
        {read}
        {button}
      </footer>
    </>
  );
}
