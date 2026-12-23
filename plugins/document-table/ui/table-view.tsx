/** One table, filling the page or, from the sheet, the whole window: documents down the side, questions along the top, and what is open beside them. */
import { type DragEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { saveAs, useDeleteTable, useTable } from "./api";
import { ACCEPT } from "./files";
import { Grid, Stack } from "./grid";
import { count, evidenceCsv, MOST, NEW, queue, type Spot, sorted, stateOf, tableCsv } from "./rules";
import { QuestionPanel } from "./question-panel";
import { ReadingPanel } from "./reading-panel";
import { Announce, Button, FullWindow, Loading, Problem, SampleNote } from "./shared/parts";
import { errorText } from "./shared/page";

/** What is open beside the table. */
export type Beside = { readonly kind: "answer"; readonly spot: Spot } | { readonly kind: "question"; readonly id: string | null } | { readonly kind: "done" } | null;
export type Order = { readonly by: string; readonly down: boolean } | null;

/** Below this there is no space for a table with a panel beside it. */
const NARROW = 720;
/** Whether the space the table was given is narrow. The page is much narrower than its window. */
function useNarrow(): readonly [boolean, (node: HTMLElement | null) => void] {
  const [narrow, setNarrow] = useState(false);
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (box === null) return undefined;
    const measure = () => setNarrow(box.clientWidth > 0 && box.clientWidth < NARROW);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);
  return [narrow, setBox];
}
/** The time, moving on while something is being read, so one that was given up on shows. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [running]);
  // Never behind a mark just made.
  return Math.max(now, Date.now() - 1_000);
}

/** The page's own frame: a bar with the way back to the list, and the table under it. */
function Page({ bar, onClose, children }: { title: string; bar: ReactNode; onClose: () => void; children: ReactNode }) {
  return (
    <div className="dt-root dt-window dt-window-page">
      <div className="dt-window-bar">
        <Button look="quiet" onClick={onClose}>
          All tables
        </Button>
        {bar}
      </div>
      <div className="dt-window-body">{children}</div>
    </div>
  );
}

export function TableView({ id, onClose, page = false }: { id: string; /** Back to the list of tables. */ onClose: () => void; /** It stands in the main area, not over the window. */ page?: boolean }) {
  const Frame = page ? Page : FullWindow;
  const held = useTable(id);
  const { table, documents, adding } = held;
  const deleteTable = useDeleteTable();
  const [beside, setBeside] = useState<Beside>(null);
  const [order, setOrder] = useState<Order>(null);
  const [only, setOnly] = useState(false);
  const [over, setOver] = useState(false);
  const skipped = useRef(new Set<string>());
  const picker = useRef<HTMLInputElement>(null);
  const [narrow, box] = useNarrow();
  const questions = table?.questions ?? [];
  const running = documents.some((document) => Object.values(document.cells).some((cell) => cell.since !== null));
  const now = useNow(running);
  const counts = count(questions, documents, now);
  const lines = useMemo(() => {
    const all = order === null ? documents : sorted(documents, questions.find((one) => one.id === order.by), order.down);
    return only ? all.filter((document) => questions.some((question) => ["look", "failed", "open"].includes(stateOf(document, question, now).kind))) : all;
    // `now` only matters while something runs, and `documents` changes then.
  }, [documents, questions, order, only]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = () => picker.current?.click();
  const add = (files: FileList | null) => {
    if (files !== null && files.length > 0) void held.addFiles([...files]);
  };
  /** On to the next answer to check, leaving `from` behind. */
  const next = (from?: Spot) => {
    const key = (spot: Spot) => `${spot.document} ${spot.question}`;
    if (from !== undefined) skipped.current.add(key(from));
    const left = queue(questions, lines, now);
    const found = left.find((spot) => !skipped.current.has(key(spot)));
    if (found !== undefined) return setBeside({ kind: "answer", spot: found });
    // All seen once. What was skipped comes round again, except the one just left.
    skipped.current.clear();
    const again = left.find((spot) => from === undefined || key(spot) !== key(from));
    setBeside(again === undefined ? { kind: "done" } : { kind: "answer", spot: again });
  };
  const startChecking = () => {
    skipped.current.clear();
    next();
  };
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(false);
      add(event.dataTransfer.files);
    },
  };

  const toCheck = counts.look + counts.unchecked;
  const shownAnswer = beside?.kind === "answer" ? { document: documents.find((one) => one.id === beside.spot.document), question: questions.find((one) => one.id === beside.spot.question) } : undefined;
  const asking = beside?.kind === "question" || (table !== null && table !== undefined && documents.length > 0 && questions.length === 0);
  const close = () => {
    setBeside(null);
  };
  const reading = documents.filter((document) => Object.values(document.cells).some((cell) => cell.since !== null)).length;

  return (
    <Frame
      title={table?.name ?? "Table"}
      onClose={onClose}
      bar={
        table === undefined || table === null ? (
          <h2>Table</h2>
        ) : (
          <>
            <Name key={table.name} name={table.name} fresh={documents.length === 0 && table.name === NEW} onRename={held.change.rename} />
            <span className="dt-state">
              {reading > 0 ? (
                <span className="dt-working">Reading {reading === 1 ? "1 document" : `${reading} documents`}</span>
              ) : counts.cells === 0 ? null : (
                <>
                  <strong>{counts.checked}</strong> of {counts.cells} checked
                </>
              )}
            </span>
            {documents.length === 0 ? null : (
              <span className="dt-actions">
                <Button onClick={pick}>Add documents</Button>
                {counts.cells === 0 ? null : <Export onTable={() => saveAs(table.name, tableCsv(table, lines, now))} onEvidence={() => saveAs(`${table.name}, with sources`, evidenceCsv(table, lines, now))} />}
                {toCheck === 0 || beside?.kind === "answer" ? null : (
                  <Button look="primary" onClick={startChecking}>
                    Check answers
                  </Button>
                )}
              </span>
            )}
          </>
        )
      }
    >
      <div className="dt-window-inner" ref={box} data-narrow={narrow || undefined} {...drop} data-over={over || undefined}>
        <input ref={picker} type="file" multiple accept={ACCEPT} className="dt-hidden" tabIndex={-1} aria-hidden="true" onChange={(event) => {
          add(event.target.files);
          event.target.value = "";
        }} />
        <div className="dt-notes">
          {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
          {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{table === undefined ? "This table didn't load." : "This may be out of date."}</Problem>}
          {table?.sample ? (
            <SampleNote
              onRemove={() =>
                void deleteTable(id)
                  .then(onClose)
                  .catch((error) => held.setProblem(errorText(error)))
              }
            >
              Six invented agreements. The answers were recorded from a real reading of them.
            </SampleNote>
          ) : null}
          {adding.left > 0 ? (
            <div className="dt-note" role="status">
              <span>
                Adding {adding.of - adding.left + 1} of {adding.of}
              </span>
            </div>
          ) : null}
          {adding.said.length === 0 ? null : (
            <div className="dt-note" role="status">
              <span>
                {adding.said.map((one) => (
                  <span key={one.name} className="dt-said">
                    <strong>{one.name}</strong> {one.why}
                  </span>
                ))}
              </span>
              <Button look="quiet" onClick={held.hush}>
                Dismiss
              </Button>
            </div>
          )}
          {counts.open > 0 && reading === 0 && adding.left === 0 && documents.length > 0 ? (
            <div className="dt-note">
              <span>{counts.open === 1 ? "1 question has no answer yet." : `${counts.open} questions have no answer yet.`}</span>
              <Button onClick={() => void held.readAll()}>Read the documents</Button>
            </div>
          ) : null}
          {counts.look + counts.failed > 0 && documents.length > 1 ? (
            <label className="dt-only">
              <input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} />
              Only documents with something to look at ({documents.filter((document) => questions.some((question) => ["look", "failed", "open"].includes(stateOf(document, question, now).kind))).length})
            </label>
          ) : null}
        </div>
        {table === undefined ? (
          held.failed === undefined ? <div className="dt-pad"><Loading label="Loading the table" /></div> : null
        ) : table === null ? (
          <div className="dt-empty">
            <h3>This table was deleted</h3>
            <Button onClick={onClose}>Back to your tables</Button>
          </div>
        ) : documents.length === 0 ? (
          <div className="dt-empty" data-drop>
            <h3>Drop your documents here</h3>
            <p>PDF, Word or text, up to {MOST.documents}. {held.reader === null ? "No model can read them yet: add a model key in Settings first." : `${held.reader} will read them.`}</p>
            <Button look="primary" onClick={pick} disabled={adding.left > 0}>
              Choose files
            </Button>
          </div>
        ) : (
          <div className="dt-split" data-beside={beside !== null || asking || undefined}>
            {narrow ? (
              <Stack documents={lines} questions={questions} now={now} onOpen={(spot) => setBeside({ kind: "answer", spot })} onQuestion={(question) => setBeside({ kind: "question", id: question })} onRemove={(document) => void held.change.removeDocument(document)} />
            ) : (
              <Grid
                documents={lines}
                questions={questions}
                now={now}
                order={order}
                onOrder={setOrder}
                open={beside}
                onOpen={(spot) => setBeside({ kind: "answer", spot })}
                onQuestion={(question) => setBeside({ kind: "question", id: question })}
                onRemove={(document) => void held.change.removeDocument(document)}
              />
            )}
            {asking ? (
              <QuestionPanel
                key={beside?.kind === "question" ? (beside.id ?? "new") : "first"}
                question={beside?.kind === "question" ? questions.find((one) => one.id === beside.id) : undefined}
                questions={questions}
                documents={documents.length}
                ready={adding.left === 0}
                change={held.change}
                onClose={questions.length === 0 ? undefined : close}
              />
            ) : shownAnswer?.document !== undefined && shownAnswer.question !== undefined ? (
              <ReadingPanel
                document={shownAnswer.document}
                question={shownAnswer.question}
                now={now}
                left={toCheck}
                look={counts.look}
                onCheck={(answer) => {
                  held.check(shownAnswer.document!, shownAnswer.question!, answer);
                  next(beside!.kind === "answer" ? beside!.spot : undefined);
                }}
                onUncheck={() => held.uncheck(shownAnswer.document!, shownAnswer.question!)}
                onAgain={() => void held.readAll({ document: shownAnswer.document!.id, question: shownAnswer.question!.id })}
                onNext={() => next(beside!.kind === "answer" ? beside!.spot : undefined)}
                onClose={close}
              />
            ) : beside?.kind === "done" ? (
              <aside className="dt-panel" aria-label="Checking">
                <div className="dt-empty">
                  <h3>{counts.checked === counts.cells ? "Every answer is checked" : "Nothing left to check"}</h3>
                  <p>{counts.checked === counts.cells ? "The export says so too, answer by answer." : "What is left hasn't been answered yet."}</p>
                  <Button look="primary" autoFocus onClick={close}>
                    Back to the table
                  </Button>
                </div>
              </aside>
            ) : null}
          </div>
        )}
        <Announce>{reading > 0 ? "Reading documents" : counts.cells === 0 ? "" : `${counts.checked} of ${counts.cells} checked, ${counts.look} to look at`}</Announce>
      </div>
    </Frame>
  );
}

function Name({ name, fresh, onRename }: { name: string; fresh: boolean; onRename: (name: string) => Promise<boolean> }) {
  const [text, setText] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (fresh) field.current?.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    if (text.trim() === "" || text.trim() === name) return setText(name);
    void onRename(text).then((done) => done || setText(name));
  };
  return (
    <h2 className="dt-name">
      <input
        ref={field}
        aria-label="Table name"
        value={text}
        maxLength={80}
        size={Math.max(8, Math.min(40, text.length + 1))}
        onChange={(event) => setText(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            // Only this field's words go back. The table stays open.
            event.preventDefault();
            setText(name);
          }
        }}
      />
    </h2>
  );
}

function Export({ onTable, onEvidence }: { onTable: () => void; onEvidence: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const done = (work?: () => void) => {
    setOpen(false);
    opener.current?.focus();
    work?.();
  };
  return (
    <span
      className="dt-menu"
      ref={box}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          done();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const items = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
          items[(items.indexOf(document.activeElement as HTMLElement) + 1) % items.length]?.focus();
        }
      }}
    >
      <Button ref={opener} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Export
      </Button>
      {open ? (
        <span role="menu" className="dt-menu-list">
          <button type="button" role="menuitem" onClick={() => done(onTable)}>
            <strong>Table</strong>
            <span>One line per document. CSV.</span>
          </button>
          <button type="button" role="menuitem" onClick={() => done(onEvidence)}>
            <strong>Every answer with its source</strong>
            <span>The words, the page and who checked. CSV.</span>
          </button>
        </span>
      ) : null}
    </span>
  );
}
