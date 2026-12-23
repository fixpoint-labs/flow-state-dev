/** One table, filling the page or, from the sheet, the whole window: documents down the side, questions along the top, and what is open beside them. */
import { type DragEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { saveAs, useDeleteTable, useTable } from "./api";
import { ACCEPT } from "./files";
import { Grid, Stack, Tick } from "./grid";
import { count, type Document, evidenceCsv, MOST, NEW, type Question, queue, type Spot, sorted, stateOf, tableCsv } from "./rules";
import { QuestionPanel } from "./question-panel";
import { ReadingPanel } from "./reading-panel";
import { Announce, Button, FullWindow, Loading, Problem } from "./shared/parts";
import { errorText } from "./shared/page";

/** What is open beside the table. */
export type Beside = { readonly kind: "answer"; readonly spot: Spot } | { readonly kind: "question"; readonly id: string | null } | { readonly kind: "done"; /** What was gone through. */ readonly of: "marked" | "rest" } | null;
export type Order = { readonly by: string; readonly down: boolean } | null;

/** Below this there is no space for a table with a panel beside it. */
const NARROW = 720;
/** Below this, what opens beside the table covers it. */
const TIGHT = 1_000;
type Space = "narrow" | "tight" | "wide";
/** How much space the table was given. The page is much narrower than its window. */
function useSpace(): readonly [Space, HTMLElement | null, (node: HTMLElement | null) => void] {
  const [space, setSpace] = useState<Space>("wide");
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (box === null) return undefined;
    const measure = () => setSpace(box.clientWidth === 0 || box.clientWidth >= TIGHT ? "wide" : box.clientWidth < NARROW ? "narrow" : "tight");
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);
  return [space, box, setBox];
}
/** The time, moving on while something is being read, so one that was given up on shows. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(Date.now);
  // A clock, only while something is being read.
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [running]);
  // Never behind a mark just made.
  return Math.max(now, Date.now() - 1_000);
}

/** The page's own frame: a bar, and the table under it. */
function Page({ title, bar, children }: { title: string; bar: ReactNode; /** For the window over the app. A page has no way to close. */ onClose?: () => void; children: ReactNode }) {
  return (
    <section className="dt-root dt-window dt-window-page" aria-label={title}>
      <div className="dt-window-bar">{bar}</div>
      <div className="dt-window-body">{children}</div>
    </section>
  );
}

const isMarked = (document: Document, question: Question, now: number): boolean => ["look", "failed"].includes(stateOf(document, question, now).kind);
const keyOf = (spot: Spot): string => `${spot.document} ${spot.question}`;

export function TableView({ id, onClose, page = false }: { id: string; /** Back to the list of tables. */ onClose: () => void; /** It stands in the main area, not over the window. */ page?: boolean }) {
  const Frame = page ? Page : FullWindow;
  const held = useTable(id);
  const { table, documents, adding } = held;
  const deleteTable = useDeleteTable();
  const [asked, setBeside] = useState<Beside>(null);
  const [order, setOrder] = useState<Order>(null);
  const [only, setOnly] = useState(false);
  const [over, setOver] = useState(false);
  /** Going from answer to answer: through the marked ones, or the rest. None: the user opened one on its own. */
  const [round, setRound] = useState<"marked" | "rest">();
  const skipped = useRef(new Set<string>());
  const picker = useRef<HTMLInputElement>(null);
  const [space, body, setBody] = useSpace();
  const questions = table?.questions ?? [];
  // What was open may have been removed, here or in another window.
  const has = (question: string) => questions.some((one) => one.id === question);
  const gone = asked?.kind === "answer" ? !has(asked.spot.question) || !documents.some((one) => one.id === asked.spot.document) : asked?.kind === "question" && asked.id !== null && !has(asked.id);
  const beside = gone ? null : asked;
  const now = useNow(documents.some((document) => questions.some((question) => document.cells[question.id]?.mark != null)));
  const counts = count(questions, documents, now);
  const marked = counts.look + counts.failed;
  const rest = counts.unchecked;
  // Nothing left to show turns it off, so it never hides everything.
  const filtered = only && marked > 0;
  const all = useMemo(() => (order === null ? documents : sorted(documents, questions.find((one) => one.id === order.by), order.down)), [documents, questions, order]);
  const openAt = beside?.kind === "answer" ? beside.spot : undefined;
  // The one being checked stays in its place until the user moves on.
  const lines = filtered ? all.filter((document) => document.id === openAt?.document || questions.some((question) => isMarked(document, question, now))) : all;

  const pick = () => picker.current?.click();
  const add = (files: FileList | null) => {
    if (files !== null && files.length > 0) void held.addFiles([...files]);
  };
  /** On to the next answer of this round, leaving `from` behind. */
  const next = (through: "marked" | "rest", from?: Spot) => {
    if (from !== undefined) skipped.current.add(keyOf(from));
    const left = queue(questions, all, now).filter((spot) => {
      const document = documents.find((one) => one.id === spot.document)!;
      return (stateOf(document, questions.find((one) => one.id === spot.question)!, now).kind === "look") === (through === "marked");
    });
    const found = left.find((spot) => !skipped.current.has(keyOf(spot)));
    setRound(through);
    setBeside(found === undefined ? { kind: "done", of: through } : { kind: "answer", spot: found });
  };
  const start = (through: "marked" | "rest") => {
    skipped.current.clear();
    next(through);
  };
  const openCell = (spot: Spot) => {
    setRound(undefined);
    setBeside({ kind: "answer", spot });
  };
  /** Close what is open beside the table, and put the keyboard back on what opened it. */
  const close = () => {
    const selector = openAt !== undefined ? `[data-cell="${keyOf(openAt)}"]` : beside?.kind === "question" && beside.id !== null ? `[data-question="${beside.id}"]` : "[data-ask]";
    setBeside(null);
    setTimeout(() => (body?.querySelector<HTMLElement>(selector) ?? body?.querySelector<HTMLElement>("[data-cell]"))?.focus());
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

  const open = openAt === undefined ? undefined : { document: documents.find((one) => one.id === openAt.document), question: questions.find((one) => one.id === openAt.question) };
  const asking = beside?.kind === "question" || (table != null && documents.length > 0 && questions.length === 0);
  const reading = documents.filter((document) => questions.some((question) => stateOf(document, question, now).kind === "reading")).length;
  const unread = counts.open + counts.failed;
  const failures = new Set(documents.flatMap((document) => questions.flatMap((question) => stateOf(document, question, now)).flatMap((state) => (state.kind === "failed" ? [state.why] : []))));
  const exported = (write: typeof tableCsv, name: string) => () => saveAs(name, write(table!, all, now));
  const grid = {
    documents: lines,
    questions,
    now,
    onOpen: openCell,
    onQuestion: (question: string) => setBeside({ kind: "question", id: question }),
    onRemove: (document: string) => void held.change.removeDocument(document).then(() => body?.querySelector<HTMLElement>("[data-cell]")?.focus()),
  };

  return (
    <Frame
      title={table?.name ?? "Table"}
      onClose={onClose}
      bar={
        <>
          <Button look="quiet" className="dt-back" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3.5L5.5 8l4.5 4.5" />
            </svg>
            All tables
          </Button>
          {table == null ? (
            <h2>Table</h2>
          ) : (
            <>
              <Name key={table.name} name={table.name} fresh={documents.length === 0 && table.name === NEW} onRename={held.change.rename} />
              {table.sample ? (
                <Sample
                  files={documents.filter((one) => one.file !== null).length}
                  onRemove={() =>
                    void deleteTable(id)
                      .then(onClose)
                      .catch((error) => held.setProblem(errorText(error)))
                  }
                />
              ) : null}
              <span className="dt-state">
                {reading > 0 ? <span className="dt-working">Reading {reading === 1 ? "1 document" : `${reading} documents`}</span> : null}
                {marked === 0 ? null : (
                  <button type="button" className="dt-filter" aria-pressed={filtered} title={filtered ? "Show every document" : "Show only documents with these"} onClick={() => setOnly(!filtered)}>
                    <i className="dt-dot" aria-hidden="true" />
                    {marked} to look at
                  </button>
                )}
                {counts.cells === 0 ? null : (
                  <span className="dt-checked">
                    <Tick />
                    {counts.checked} of {counts.cells} checked
                  </span>
                )}
              </span>
              {documents.length === 0 ? null : (
                <span className="dt-actions">
                  <Button onClick={pick}>Add documents</Button>
                  {questions.length === 0 || questions.length >= MOST.questions ? null : (
                    <Button data-ask="" onClick={() => setBeside({ kind: "question", id: null })}>
                      Ask a question
                    </Button>
                  )}
                  {counts.cells === 0 ? null : <Export onTable={exported(tableCsv, table.name)} onEvidence={exported(evidenceCsv, `${table.name}, with sources`)} />}
                  {beside?.kind === "answer" || beside?.kind === "done" || counts.look + rest === 0 ? null : counts.look > 0 ? (
                    <Button look="primary" onClick={() => start("marked")}>
                      Check {counts.look} marked
                    </Button>
                  ) : (
                    <Button look={counts.checked === 0 ? "primary" : undefined} onClick={() => start("rest")}>
                      Check {counts.checked === 0 ? "answers" : "the rest"}
                    </Button>
                  )}
                </span>
              )}
            </>
          )}
        </>
      }
    >
      <div
        className="dt-window-inner"
        ref={setBody}
        data-space={space}
        {...drop}
        data-over={over || undefined}
      >
        <input
          ref={picker}
          type="file"
          multiple
          accept={ACCEPT}
          className="dt-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            add(event.target.files);
            event.target.value = "";
          }}
        />
        <div className="dt-notes">
          {held.lost.length === 0 ? null : (
            <div className="dt-note" data-tone="problem" role="alert">
              <span>
                {held.lost.map((one, at) => (
                  <span key={at} className="dt-said">
                    What you said of “{one.question}” in <strong>{one.document}</strong> wasn't saved. {one.why}
                  </span>
                ))}
              </span>
              <Button onClick={held.clearLost}>Dismiss</Button>
            </div>
          )}
          {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
          {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{table === undefined ? "This table didn't load." : "This may be out of date."}</Problem>}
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
                {adding.said.map((one, at) => (
                  <span key={at} className="dt-said">
                    <strong>{one.name}</strong> {one.why}
                  </span>
                ))}
              </span>
              <Button look="quiet" onClick={held.hush}>
                Dismiss
              </Button>
            </div>
          )}
          {unread > 0 && reading === 0 && adding.left === 0 ? (
            <div className="dt-note">
              <span>
                {unread === 1 ? "1 question has no answer yet." : `${unread} questions have no answer yet.`}
                {counts.failed === 0 ? "" : counts.failed === 1 ? " Reading it didn't work." : ` Reading didn't work for ${counts.failed} of them.`}
                {failures.size === 1 ? ` ${[...failures][0]}` : ""}
              </span>
              <Button onClick={() => void held.readAll()}>{counts.failed === 0 ? "Read the documents" : "Try again"}</Button>
            </div>
          ) : null}
        </div>
        {table === undefined ? (
          held.failed === undefined ? (
            <div className="dt-pad">
              <Loading label="Loading the table" />
            </div>
          ) : null
        ) : table === null ? (
          <div className="dt-empty">
            <h3>This table was deleted</h3>
            <Button onClick={onClose}>Back to your tables</Button>
          </div>
        ) : documents.length === 0 ? (
          <div className="dt-empty" data-drop>
            <h3>Drop your documents here</h3>
            <p>PDF, Word or text, up to {MOST.documents}.</p>
            <Button look="primary" onClick={pick} disabled={adding.left > 0}>
              Choose files
            </Button>
            <p className="dt-hint">{held.reader === null ? "No model can read them yet: add a model key in Settings first." : `Their words are sent to ${held.reader} to be read.`}</p>
          </div>
        ) : (
          <div className="dt-split" data-beside={beside !== null || asking || undefined}>
            {space === "narrow" ? <Stack {...grid} /> : <Grid {...grid} order={order} onOrder={setOrder} open={beside} />}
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
            ) : open?.document !== undefined && open.question !== undefined ? (
              <ReadingPanel
                document={open.document}
                question={open.question}
                now={now}
                left={round === "rest" ? `${rest} left` : round === "marked" ? `${counts.look} marked left` : ""}
                more={counts.look + rest > 0}
                onCheck={(answer) => {
                  held.check(open.document!, open.question!, answer);
                  if (round !== undefined) next(round, openAt);
                }}
                onKeep={() => {
                  held.keep(open.document!, open.question!);
                  if (round !== undefined) next(round, openAt);
                }}
                onUncheck={() => held.uncheck(open.document!, open.question!)}
                onAgain={() => void held.readAll({ document: open.document!.id, question: open.question!.id })}
                onNext={() => next(round ?? (counts.look > 0 ? "marked" : "rest"), openAt)}
                onClose={close}
              />
            ) : beside?.kind === "done" ? (
              <aside className="dt-panel" aria-label="Checking">
                <Done of={beside.of} left={beside.of === "marked" ? counts.look : rest} rest={rest} marked={counts.look} all={counts.checked === counts.cells} onClose={close} onGo={start} />
              </aside>
            ) : null}
          </div>
        )}
        <Announce>{reading > 0 ? "Reading documents" : counts.cells === 0 ? "" : `${counts.checked} of ${counts.cells} checked, ${marked} to look at`}</Announce>
      </div>
    </Frame>
  );
}

/** Says the table is made up, and takes it away in one press. It asks first when the user put files of their own in it. */
function Sample({ files, onRemove }: { files: number; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <span className="dt-sample">
      <span className="dt-tag" title="Made-up agreements to try this with">
        Sample
      </span>
      {asking ? (
        <span className="dt-actions" onBlur={(event) => event.currentTarget.contains(event.relatedTarget as Node | null) || setAsking(false)}>
          <Button look="danger" autoFocus onClick={onRemove}>
            Remove with your {files === 1 ? "file" : `${files} files`}
          </Button>
          <Button look="quiet" onClick={() => setAsking(false)}>
            Keep
          </Button>
        </span>
      ) : (
        <Button look="quiet" aria-label="Remove sample" onClick={files > 0 ? () => setAsking(true) : onRemove}>
          Remove
        </Button>
      )}
    </span>
  );
}

/** The end of a round of checking: what was gone through, and what wasn't. */
function Done({ of, left, rest, marked, all, onClose, onGo }: { of: "marked" | "rest"; /** Skipped in this round. */ left: number; rest: number; marked: number; all: boolean; onClose: () => void; onGo: (through: "marked" | "rest") => void }) {
  const skipped = left > 0;
  return (
    <div className="dt-empty">
      <h3>{all ? "Every answer is checked" : skipped ? `You skipped ${left}` : marked > 0 ? `${marked === 1 ? "1 marked answer still needs" : `${marked} marked answers still need`} a look` : of === "marked" ? "The marked answers are checked" : "Every answer that was read is checked"}</h3>
      <p>
        {all
          ? "The export says so too, answer by answer."
          : of === "marked" && rest > 0
            ? `${rest === 1 ? "1 other hasn't" : `${rest} others haven't`} been checked. Nothing about them looked wrong, and the export says they are unchecked.`
            : skipped || marked > 0
              ? "The export says so."
              : ""}
      </p>
      <span className="dt-actions">
        <Button look="primary" autoFocus onClick={onClose}>
          Back to the table
        </Button>
        {skipped ? <Button onClick={() => onGo(of)}>Go through {left === 1 ? "it" : "them"} again</Button> : null}
        {of === "rest" && marked > 0 ? <Button onClick={() => onGo("marked")}>Check {marked} marked</Button> : null}
        {of === "marked" && rest > 0 ? <Button onClick={() => onGo("rest")}>Check the {rest === 1 ? "other one" : `other ${rest}`}</Button> : null}
      </span>
    </div>
  );
}

function Name({ name, fresh, onRename }: { name: string; fresh: boolean; onRename: (name: string) => Promise<boolean> }) {
  const [text, setText] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  // A new table is named first: its placeholder name is selected, so typing replaces it.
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
  // Opened: the keyboard goes to the first choice, and a press anywhere else closes it.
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
            <span>The words, the page, and if it was checked. CSV.</span>
          </button>
        </span>
      ) : null}
    </span>
  );
}
