// FIX-3539.
/**
 * Work items as the page says them: the words for where one is and who has it, and the list's
 * groups and order. Everything here is read from the shared records, and nothing is kept.
 */
import { useCallback, useMemo, useState } from "react";
import { errorText } from "@flow-state-dev/core/helpers";
import { useView } from "@flow-state-dev/react";
import { WORK_ITEM_FLOW, workItemListView, workItemTasksView, type ListedWorkItem, type WorkItem, type WorkItemList, type WorkItemRef } from "@flow-state-dev/work-items/browser";
import { useRun } from "../../plugin-ui/data";
import { useAppClient } from "../app";

/** The key of the *Work* page and its list, in the `pages` and `sidebars` slots. */
export const WORK_PAGE = "work";
/** How many done and observed items a first read takes, and each *Show more* adds. */
export const LIST_PAGE = 50;

/** An item's id, as a link to its page names it. */
export const itemIdOf = ({ type, key }: WorkItemRef): string => `${type}:${encodeURIComponent(key)}`;
/** The item a page was opened for; `undefined` for text that names none. */
export function refOf(id: string): WorkItemRef | undefined {
  const colon = id.indexOf(":");
  if (colon < 1) return undefined;
  try {
    return { type: id.slice(0, colon), key: decodeURIComponent(id.slice(colon + 1)) };
  } catch {
    return undefined;
  }
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** A type's name as a heading: `pull-request` is "Pull request". */
export const typeLabel = (type: string): string => capital(type.replaceAll("-", " "));
/** A milestone's name as the page says it. */
export const milestoneLabel = (name: string): string => capital(name.replaceAll("-", " "));

/** The number its source gives an item, such as a pull request's, when its key ends in one. */
export const numberOfItem = (key: string): string | undefined => /[#/](\d+)$/.exec(key)?.[1];

/** What an item is called: its title, behind its number when its source gives it one. */
export function titleOfItem({ key, title }: Pick<WorkItem, "key" | "title">): string {
  const number = numberOfItem(key);
  return [number === undefined ? undefined : `#${number}`, title ?? (number === undefined ? key : key.slice(0, -number.length - 1))].filter(Boolean).join(" ");
}

/** An item's own name, for a screen that reads it whole: a pull request's is on its facts. */
export function nameOfItem(item: WorkItem): string {
  const given = (item.facts as { title?: unknown } | null)?.title;
  return titleOfItem({ key: item.key, title: item.title ?? (typeof given === "string" ? given : null) });
}

const STATUS_WORDS: Record<WorkItem["status"], string> = { proposed: "Proposed", defined: "Agreed", planned: "Planned", inProgress: "In progress", done: "Done", cancelled: "Cancelled" };
/** Where an item is, in a word: its outcome once it has one. */
export const statusWord = ({ status, outcome }: Pick<WorkItem, "status" | "outcome">): string => (outcome === null ? STATUS_WORDS[status] : capital(outcome));

export const isOpenItem = ({ status }: Pick<WorkItem, "status">): boolean => status !== "done" && status !== "cancelled";

/** Where a listed item is: "P1 · Built, round 2 of 3". */
export function placeWords(item: ListedWorkItem): string {
  const { milestone, round, priority } = item;
  // One nobody here started is open at its source, and that's all.
  const at = item.forUser === null && isOpenItem(item) ? "Open" : milestone === null || !isOpenItem(item) ? statusWord(item) : `${milestoneLabel(milestone)}${round === null || round.now === 0 ? "" : `, round ${round.now} of ${Math.max(round.most, round.now)}`}`;
  return priority === null ? at : `${priority} · ${at}`;
}

/** Who has an item, to `me`. */
export const holderWords = ({ holder }: Pick<WorkItem, "holder">, me: string): string => (holder === null ? "Nobody has it" : holder === me ? "You have it" : `${holder} has it`);

/** What waits on you first, then by priority, then the latest change. */
const inListOrder = (a: ListedWorkItem, b: ListedWorkItem): number =>
  Number(b.waits !== null) - Number(a.waits !== null) || (a.priority ?? "P9").localeCompare(b.priority ?? "P9") || (b.changedAt ?? "").localeCompare(a.changedAt ?? "");

/** The open items by type: work of the app's own first, then what comes from a source, then types this app no longer has. */
export function groupsOf({ types, open }: Pick<WorkItemList, "types" | "open">): { type: string; items: ListedWorkItem[] }[] {
  const names = [...types.filter((type) => !type.hasSource), ...types.filter((type) => type.hasSource)].map(({ name }) => name);
  return [...new Set([...names, ...open.map(({ type }) => type)])].flatMap((type) => {
    const items = open.filter((item) => item.type === type).sort(inListOrder);
    return items.length === 0 ? [] : [{ type, items }];
  });
}

/** Every open item that's for somebody, live, with as many done and observed ones as asked for. */
export function useWorkList(closed = LIST_PAGE, observed = LIST_PAGE) {
  const { client, pollIntervalMs } = useAppClient();
  return useView(workItemListView, { closed, observed }, { client, pollIntervalMs });
}

/** The user's own tasks for items, live; `undefined` until read. */
export function useItemTasks() {
  const { client, pollIntervalMs } = useAppClient();
  return useView(workItemTasksView, {}, { client, pollIntervalMs }).value;
}

/** What the server answers to a press or a change. */
type Answered = { item: WorkItem | null; refused?: string };

/** Press and change items. `act` resolves to the item, or to nothing when it was refused: `problem` then says why, in the server's words. */
export function useItemActions() {
  const run = useRun(WORK_ITEM_FLOW);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const act = useCallback(
    async (action: string, input: Record<string, unknown>): Promise<WorkItem | undefined> => {
      setBusy(true);
      setProblem(null);
      try {
        const { item, refused } = await run<Answered>(action, input);
        if (refused === undefined && item !== null) return item;
        setProblem(refused ?? "That didn't work. Try again.");
      } catch (error) {
        setProblem(errorText(error));
      } finally {
        setBusy(false);
      }
      return undefined;
    },
    [run],
  );
  return useMemo(() => ({ act, busy, problem }), [act, busy, problem]);
}

/** An item as a task under it names it. */
const named = (item: Pick<WorkItem, "type" | "key" | "title">) => ({ id: itemIdOf(item), name: titleOfItem(item) });
export type TaskItem = Readonly<ReturnType<typeof named>>;

/** The item each task of conversation `sessionId` is under, by the task's id: the one it's for, before one it opened or worked on. */
export function useTaskItems(sessionId: string): ReadonlyMap<string, TaskItem> {
  const tasks = useItemTasks();
  return useMemo(
    () =>
      new Map(
        (tasks ?? []).flatMap(({ task, session, items }) => {
          const item = (["for", "workedOn", "opened"] as const).flatMap((link) => items.filter((each) => each.link === link))[0];
          return session !== sessionId || item === undefined ? [] : [[task, named(item)] as const];
        }),
      ),
    [tasks, sessionId],
  );
}

type TaskEntry<T> = { readonly task: T; readonly item?: TaskItem } | { readonly item: TaskItem; readonly tasks: readonly T[] };

/**
 * A section's tasks with the ones under one item drawn together, where the first of them stood. An
 * item with one task here has no group, and its task carries the item's name, unless it waits on you.
 */
export function groupedByItem<T extends { readonly id: string }>(tasks: readonly T[], itemOf: (task: T) => TaskItem | undefined, waits: (item: string) => boolean): TaskEntry<T>[] {
  const under = new Map<string, T[]>();
  for (const task of tasks) {
    const item = itemOf(task);
    if (item !== undefined) under.set(item.id, [...(under.get(item.id) ?? []), task]);
  }
  return tasks.flatMap((task): TaskEntry<T>[] => {
    const item = itemOf(task);
    if (item === undefined) return [{ task }];
    const all = under.get(item.id)!;
    if (all.length < 2 && !waits(item.id)) return [{ task, item }];
    return all[0] === task ? [{ item, tasks: all }] : [];
  });
}
