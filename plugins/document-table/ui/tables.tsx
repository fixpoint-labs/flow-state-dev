/** The user's tables, and the way into one. */
import { type ReactNode, useState } from "react";
import { Button, Loading, Problem, Welcome, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { type ListedTable, useDeleteTable, useSend, useTables } from "./api";
import { count, type Counts, NEW } from "./rules";
import "./document-table.css";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function Tables({ onOpen }: { onOpen: (table: string) => void }): ReactNode {
  const { value, failed, refresh } = useTables();
  const send = useSend();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const start = async (action: "newTable" | "openSample") => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { table } = await send<{ table: string }>(action, action === "newTable" ? { name: NEW } : {});
      onOpen(table);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const actions = (first: boolean) => (
    <>
      <Button look="primary" disabled={busy} onClick={() => void start("newTable")}>
        New table
      </Button>
      {first || !value?.tables.some((table) => table.sample) ? (
        <Button look="quiet" disabled={busy} onClick={() => void start("openSample")}>
          Open a sample
        </Button>
      ) : null}
    </>
  );

  return (
    <>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your tables didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading label="Loading your tables" /> : null
      ) : value.tables.length === 0 ? (
        <Welcome icon={<PluginIcon size={64} />} title="Ask every document the same questions" actions={actions(true)}>
          Add contracts, invoices or reports and write your questions once. You get a table, with the exact words behind every answer.
        </Welcome>
      ) : (
        <>
          <div className="dt-list-head">
            <p>One line per document, one column per question.</p>
            <span className="dt-actions">{actions(false)}</span>
          </div>
          <ul className="dt-tables" aria-label="Your tables">
            {value.tables.map((table) => (
              <Listed key={table.id} table={table} onOpen={() => onOpen(table.id)} onDeleted={refresh} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** What is left to do on a table, in a few words. */
export function progress(counts: Counts): string {
  if (counts.reading > 0) return "Reading documents";
  if (counts.cells === 0) return "";
  if (counts.checked === counts.cells) return "All checked";
  const left = [counts.look > 0 ? `${counts.look} to look at` : "", counts.open + counts.failed > 0 ? `${counts.open + counts.failed} not answered` : ""].filter(Boolean);
  return [`${counts.checked} of ${counts.cells} checked`, ...left].join(", ");
}

function Listed({ table, onOpen, onDeleted }: { table: ListedTable; onOpen: () => void; onDeleted: () => void }) {
  const remove = useDeleteTable();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const counts = count(table.questions, table.documents, Date.now());
  const share = counts.cells === 0 ? 0 : counts.checked / counts.cells;
  return (
    <li className="dt-listed">
      <button type="button" className="dt-listed-open" onClick={onOpen}>
        <span className="dt-listed-name">
          {table.name}
          {table.sample ? <span className="dt-tag">Sample</span> : null}
        </span>
        <span className="dt-listed-line">
          {many(table.documents.length, "document")}, {many(table.questions.length, "question")}
          {progress(counts) === "" ? "" : `. ${progress(counts)}`}
        </span>
        <span className="dt-meter" aria-hidden="true">
          <i style={{ transform: `scaleX(${share})` }} />
        </span>
      </button>
      {asking ? (
        <span className="dt-actions" role="group" aria-label={`Delete ${table.name} and its documents?`}>
          <Button
            look="danger"
            autoFocus
            onClick={() => {
              setProblem(undefined);
              void remove(table.id)
                .then(onDeleted)
                .catch((error) => setProblem(errorText(error)));
            }}
          >
            {table.sample ? "Remove sample" : "Delete table"}
          </Button>
          <Button look="quiet" onClick={() => setAsking(false)}>
            Keep
          </Button>
        </span>
      ) : (
        <Button look="quiet" aria-label={`${table.sample ? "Remove" : "Delete"} ${table.name}`} onClick={() => (table.sample ? void remove(table.id).then(onDeleted, (error) => setProblem(errorText(error))) : setAsking(true))}>
          {table.sample ? "Remove sample" : "Delete"}
        </Button>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </li>
  );
}
