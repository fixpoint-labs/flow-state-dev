/** A list of issues in groups, or a board of them (`data:linear:issues`). */
import { useState } from "react";
import type { WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import type { GroupBy, IssuesValue, Listed, Row } from "./api";
import { Card, Chevron, daysTo, Details, Few, isOpen, IssueLine, Priority, PRIORITIES, StatusMark, TYPES, useAgain } from "./cards";

const NAMES: Record<GroupBy | "own", string> = { own: "As sorted", status: "Status", priority: "Priority", assignee: "Assignee", project: "Project", cycle: "Cycle", label: "Label", due: "Due date", none: "No groups" };
const DUE = ["Overdue", "Due in 7 days", "Due later", "No due date"];
const NOBODY: Partial<Record<GroupBy, string>> = { assignee: "Nobody", project: "No project", cycle: "No cycle", label: "No label" };
const OTHERS = "Everything else";
/** The lines of a group shown before the rest are asked for. */
const MOST = 5;

interface Group {
  readonly title: string;
  readonly rows: readonly Row[];
}
const dueOf = (row: Row) => (row.due === null || !isOpen(row) ? DUE[3]! : daysTo(row.due) < 0 ? DUE[0]! : daysTo(row.due) <= 7 ? DUE[1]! : DUE[2]!);

function groupsOf(rows: readonly Row[], by: GroupBy | "own", own: IssuesValue["groups"]): Group[] {
  const all = new Map<string, Row[]>((by === "own" ? (own ?? []).map((one) => one.title) : by === "due" ? DUE : by === "priority" ? PRIORITIES : []).map((title) => [title, []]));
  const put = (title: string, row: Row) => void (all.get(title)?.push(row) ?? all.set(title, [row]));
  for (const row of rows) {
    if (by === "own") put(own?.find((one) => one.issues.includes(row.id))?.title ?? OTHERS, row);
    else if (by === "none") put("", row);
    else if (by === "due") put(dueOf(row), row);
    // An issue with two labels is in both groups.
    else if (by === "label") for (const label of row.labels.length === 0 ? [NOBODY.label!] : row.labels) put(label, row);
    else put(row[by] ?? NOBODY[by]!, row);
  }
  const groups = [...all].filter(([, found]) => found.length > 0).map(([title, found]) => ({ title, rows: found }));
  if (by === "status") return groups.sort((a, b) => TYPES.indexOf(a.rows[0]!.type) - TYPES.indexOf(b.rows[0]!.type) || b.rows.length - a.rows.length);
  if (by === "own" || by === "due" || by === "priority" || by === "none") return groups;
  return groups.sort((a, b) => Number(a.title === NOBODY[by]) - Number(b.title === NOBODY[by]) || b.rows.length - a.rows.length);
}

export default function IssuesCard({ item }: WorkstationCardProps<IssuesValue>) {
  const { title, query, first, groups: own, layout } = item.value;
  const { now, button, problem, read } = useAgain<Listed>(item.value, "list", { query, first });
  const [by, setBy] = useState<GroupBy | "own">(own === undefined || own.length === 0 ? item.value.groupBy : "own");
  const [board, setBoard] = useState(layout === "board");
  // Linear's own order counts when one was asked for; otherwise the most urgent and furthest along come first.
  const rows = query.orderBy !== undefined && query.orderBy !== "priority" ? now.issues : [...now.issues].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || TYPES.indexOf(a.type) - TYPES.indexOf(b.type));
  const groups = groupsOf(rows, by, own);
  // One person's list says their name once, in its title.
  const alone = new Set(rows.map((row) => row.assignee)).size < 2;
  const shown = alone && by !== "assignee" ? groups.map((group) => ({ ...group, rows: group.rows.map((row) => ({ ...row, assignee: null })) })) : groups;
  return (
    <Card
      title={title}
      count={now.more ? `first ${now.issues.length}` : now.issues.length}
      tools={
        <>
          <label className="lin-by">
            <span className="wsp-hidden">Group by</span>
            <select value={by} onChange={(event) => setBy(event.target.value as GroupBy | "own")}>
              {(Object.keys(NAMES) as (GroupBy | "own")[])
                .filter((one) => one !== "own" || (own !== undefined && own.length > 0))
                .map((one) => (
                  <option key={one} value={one}>
                    {NAMES[one]}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" className="lin-tool" aria-pressed={board} aria-label="Board" title="Board" onClick={() => setBoard(!board)}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <rect x="1.5" y="2" width="4.5" height="10" rx="1" />
              <rect x="8" y="2" width="4.5" height="6" rx="1" />
            </svg>
          </button>
          {button}
        </>
      }
      foot={read}
    >
      {problem}
      {rows.length === 0 ? <p className="lin-soft">No issues match.</p> : board ? <Board key={by} groups={shown} by={by} /> : shown.map((group, i) => (
          // The first groups are open, about ten lines in all.
          <Fold key={`${by}${group.title}`} group={group} by={by} open={shown.slice(0, i).reduce((lines, one) => lines + Math.min(one.rows.length, MOST), 0) < 10 && group.rows.some(isOpen)} alone={shown.length === 1} />
        ))}
    </Card>
  );
}

const Mark = ({ group, by }: { group: Group; by: string }) => (by === "status" ? <StatusMark type={group.rows[0]!.type} /> : by === "priority" ? <Priority priority={group.title} /> : null);

function Fold({ group, by, open: atFirst, alone }: { group: Group; by: string; open: boolean; alone: boolean }) {
  const [open, setOpen] = useState(atFirst || alone);
  const list = (
    <Few items={group.rows} most={alone ? 10 : MOST}>
      {(row) => <IssueLine key={row.id} row={row} without={by} />}
    </Few>
  );
  if (group.title === "") return list;
  return (
    <section className="lin-group">
      <h4>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Mark group={group} by={by} />
          {group.title}
          <span>{group.rows.length}</span>
          <Chevron open={open} />
        </button>
      </h4>
      {open ? list : null}
    </section>
  );
}

function Board({ groups, by }: { groups: readonly Group[]; by: string }) {
  const [open, setOpen] = useState<Row>();
  return (
    <>
      <div className="lin-board" tabIndex={0} role="group" aria-label="Board">
        {groups.map((group) => (
          <section key={group.title}>
            <h4>
              <Mark group={group} by={by} />
              {group.title || "All"}
              <span>{group.rows.length}</span>
            </h4>
            <Few items={group.rows} most={MOST}>
              {(row) => (
                <li key={row.id}>
                  <button type="button" className="lin-tile" aria-expanded={open?.id === row.id} onClick={() => setOpen(open?.id === row.id ? undefined : row)}>
                    <span className="lin-id">{row.id}</span>
                    <span>{row.title}</span>
                    <span className="lin-end">
                      {by === "priority" ? null : <Priority priority={row.priority} />}
                      {by === "assignee" || row.assignee === null ? null : <span className="lin-who">{row.assignee}</span>}
                      {by === "status" ? null : <StatusMark type={row.type} />}
                    </span>
                  </button>
                </li>
              )}
            </Few>
          </section>
        ))}
      </div>
      {open === undefined ? null : (
        <section aria-label={open.id}>
          <h4>
            <span className="lin-id">{open.id}</span> {open.title}
          </h4>
          <Details key={open.id} row={open} />
        </section>
      )}
    </>
  );
}
