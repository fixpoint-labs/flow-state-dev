/**
 * The list beside the page (`teammates.sidebars`): what waits for the user first, then the rest.
 * Teammates keeps it mounted while another list is shown, so it also keeps the runs moving.
 */
import { type Shelf, useKeepMoving, useNow, useShelf } from "./api";
import { currentOf, needsYou, type Run } from "./rules";
import { Button, Loading } from "./shared/parts";
import { count, standing } from "./words";
import "./runbooks.css";

type Entry = { readonly item: string; readonly name: string; readonly line: string };

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  const { value } = useShelf();
  const now = useNow(5_000);
  useKeepMoving(value, now);
  const group = (name: string, entries: readonly Entry[], yours = false) =>
    entries.length === 0 ? null : (
      <section>
        <h3>{name}</h3>
        <ul data-yours={yours || undefined}>
          {entries.map(({ item, name: called, line }) => (
            <li key={item}>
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
    <div className="rb-root rb-side">
      {value === undefined ? <Loading /> : <Groups shelf={value} now={now} group={group} />}
      <div>
        <Button onClick={() => openPage("runbooks", "new")}>New runbook</Button>
      </div>
    </div>
  );
}

function Groups({ shelf, now, group }: { shelf: Shelf; now: number; group: (name: string, entries: readonly Entry[], yours?: boolean) => React.ReactNode }) {
  const open = shelf.runs.filter((run) => run.ended === null);
  const entry = (run: Run): Entry => ({ item: `run.${run.id}`, name: `${run.runbookName} ${run.name}`, line: needsYou(run, now) ? run.steps[currentOf(run)]!.title : standing(run, now) });
  if (shelf.runbooks.length === 0) return <p className="rb-aside">No runbooks yet.</p>;
  return (
    <>
      {group("Waiting for you", open.filter((run) => needsYou(run, now)).map(entry), true)}
      {group("Under way", open.filter((run) => !needsYou(run, now)).map(entry))}
      {group("All runbooks", shelf.runbooks.map((book) => ({ item: `book.${book.id}`, name: book.name, line: count(book.steps.length, "step") })))}
    </>
  );
}
