/**
 * The list beside the page (`workstation.sidebars`): what is late or due today first, then what waits for the user, then the rest.
 * Workstation keeps it mounted while another list is shown, so it also picks up a run that was left halfway.
 */
import { Button, Loading, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { type Shelf, usePickUp, useNow, useShelf, useYours } from "./api";
import { currentOf, dayOf, type Run } from "./rules";
import { count, pressWords, sorted, standing } from "./words";
import "./runbooks.css";

type Entry = { readonly item: string; readonly name: string; readonly line: string; readonly mark?: boolean };

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  const { value } = useShelf();
  const now = useNow(5_000);
  usePickUp(value, now);
  const yours = useYours(value, now);
  const group = (name: string, entries: readonly Entry[]) =>
    entries.length === 0 ? null : (
      <section>
        <h3>{name}</h3>
        <ul>
          {entries.map(({ item, name: called, line, mark }) => (
            <li key={item} data-yours={mark || undefined}>
              <button type="button" aria-current={page?.key === "runbooks" && page.item === item ? "page" : undefined} onClick={() => openPage("runbooks", item)}>
                <strong>{called}</strong>
                <small>{line}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <Screen accent="teal" className="rb-root rb-side">
      {value === undefined ? <Loading /> : <Groups shelf={value} now={now} yours={yours} group={group} />}
      <div>
        <Button onClick={() => openPage("runbooks", "new")}>New runbook</Button>
      </div>
    </Screen>
  );
}

function Groups({ shelf, now, yours, group }: { shelf: Shelf; now: number; yours: (run: Run) => boolean; group: (name: string, entries: readonly Entry[]) => React.ReactNode }) {
  const today = dayOf(now);
  const open = sorted(shelf.runs, yours, today);
  const entry = (run: Run): Entry => ({ item: `run.${run.id}`, name: `${run.runbookName} ${run.name}`, line: pressWords(run, today) ?? (yours(run) ? run.steps[currentOf(run)]!.title : standing(run, now)), mark: yours(run) });
  if (shelf.runbooks.length === 0) return <p className="rb-aside">No runbooks yet.</p>;
  return (
    <>
      {group("Late or due today", open.due.map(entry))}
      {group("Waiting for you", open.yours.map(entry))}
      {group("Under way", open.others.map(entry))}
      {group("All runbooks", shelf.runbooks.map((book) => ({ item: `book.${book.id}`, name: book.name, line: count(book.steps.length, "step") })))}
    </>
  );
}
