/** The spec as a list: every line with its status, the reason for it and who checked it last, edited in place. */
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Announce, Button, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { Details } from "./details";
import { apply, freshId, headingText, isHeading, jobOf, judge, type Line, linesIn, LONGEST, lost, numbers, Refused, type State } from "./rules";
import { ago, type Said, LABEL, lines as countLines, linesNamed, reason } from "./words";

const SHAPE: Record<State, ReactNode> = {
  proven: <path d="M6.5 11.5l3 3 6-7" />,
  yours: <path d="M6.5 11.5l3 3 6-7" />,
  broken: <path d="M7.5 7.5l7 7M14.5 7.5l-7 7" />,
  untrue: <path d="M7.5 7.5l7 7M14.5 7.5l-7 7" />,
  open: null,
};
const Mark = ({ state }: { state: State }) => (
  <svg className="ls-mark" data-state={state} viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="11" cy="11" r="9.5" />
    {SHAPE[state]}
  </svg>
);
export const Sentence = ({ said }: { said: Said }) => <>{said.map((part, at) => (typeof part === "string" ? part : <code key={at} data-extra={part.extra}>{part.code}</code>))}</>;

/** Take `line` out, with a way back. */
export const removeLine = (held: Held, line: Line) =>
  void held.edit([{ do: "remove", id: line.id }], { said: isHeading(line.text) ? "Heading removed." : `Line ${numbers(held.spec).get(line.id)} removed.`, edits: [{ do: "restore", id: line.id }] });

export function Document({ held, sample = false, checking, only, opened, aside = false, onCheck, startOf, openTask, openTeammate }: { held: Held; sample?: boolean; checking: ReadonlySet<string>; /** Show only the lines this is true of. */ only?: (state: State) => boolean; /** Which line is open, when the address keeps it. */ opened?: { readonly line: string | undefined; readonly open: (line?: string) => void }; /** The open line is drawn beside the list, not in it. */ aside?: boolean; /** Have Spec Checker look at one line again. Missing while it can't. */ onCheck?: (line: Line) => void; /** Send a coder for one line, where that makes sense now. */ startOf?: (line: Line) => (() => void) | undefined } & /* The sample has none. */ Partial<Pick<WorkstationLinks, "openTeammate" | "openTask">>) {
  const { spec, verdicts, edit, undo, undone } = held;
  // With the words as they stood when editing began: another window may change them meanwhile.
  const [editing, setEditing] = useState<{ readonly id: string; readonly from: string }>();
  const [here, setHere] = useState<string>();
  const open = opened === undefined ? here : opened.line;
  const setOpen = opened === undefined ? setHere : opened.open;
  const [risk, setRisk] = useState<readonly string[]>([]);
  const page = useRef<HTMLOListElement>(null);
  const number = numbers(spec);

  const cost = undo === undefined || undo.lost.length === 0 ? "" : `L${linesNamed(undo.lost.map((id) => number.get(id))).slice(1)} lost ${undo.lost.length === 1 ? "its" : "their"} proof.`;
  const back = undone?.lost.filter((id) => ["proven", "yours"].includes(verdicts.get(id)?.state ?? "")) ?? [];
  const told = undo !== undefined ? `${undo.said} ${cost}` : undone === undefined ? "" : back.length === 0 ? "Undone." : `Undone. L${linesNamed(back.map((id) => number.get(id))).slice(1)} ${back.length === 1 ? "is" : "are"} proven again.`;
  // Undo goes away once pressed. The keyboard goes on from the line it brought back.
  useEffect(() => {
    if (undone === undefined) return;
    const id = undone.from ?? undone.edits.flatMap((one) => ("id" in one ? [one.id] : []))[0];
    (words(id ?? "") ?? page.current?.closest(".ls-page")?.querySelector<HTMLElement>(".ls-adder textarea"))?.focus({ preventScroll: true });
  }, [undone]);

  // The changed line goes to the top when the foot of the page would cover what it cost.
  const struck = undo !== undefined && undo.lost.length > 0 ? undo.n : undefined;
  useEffect(() => {
    if (struck === undefined) return;
    const line = (id: string | null) => page.current?.querySelector<HTMLElement>(`[data-line="${id}"]`);
    const foot = aside ? undefined : page.current?.closest(".ls-case")?.querySelector(".ls-todo")?.getBoundingClientRect().top;
    if (foot !== undefined && undo!.lost.some((id) => (line(id)?.getBoundingClientRect().bottom ?? 0) > foot)) line(undo!.from)?.scrollIntoView?.({ block: "start" });
  }, [struck]);

  const words = (id: string) => page.current?.querySelector<HTMLElement>(`[data-line="${id}"] .ls-words`);
  const stop = (id: string) => {
    setEditing(undefined);
    setRisk([]);
    requestAnimationFrame(() => words(id)?.focus({ preventScroll: true }));
  };
  const toggle = (id: string) => {
    setOpen(open === id ? undefined : id);
    // Clear of what stays at the foot of the page.
    if (open !== id && !aside) requestAnimationFrame(() => page.current?.querySelector(`[data-line="${id}"]`)?.scrollIntoView?.({ block: "nearest" }));
  };
  const save = (line: Line, text: string) => {
    const from = editing?.from ?? line.text;
    const to = text.trim().replace(/\s+/g, " ");
    if (to === from || to === line.text) return stop(line.id);
    const said = isHeading(line.text) ? "Heading changed." : `You changed line ${number.get(line.id)}.`;
    if (edit([{ do: "reword", id: line.id, text, from }], { said, from: line.id, edits: [{ do: "reword", id: line.id, text: from, from: to }] })) stop(line.id);
    // Refused, and told what it says now: a second Save is meant for those words.
    else setEditing({ id: line.id, from: line.text });
  };
  const forecast = (line: Line, text: string) => {
    try {
      const after = apply(spec, [{ do: "reword", id: line.id, text, from: line.text }], { by: "You", at: 0, seen: held.seen });
      setRisk(lost(verdicts, judge(after, held.seen)));
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      setRisk([]);
    }
  };
  const remove = (line: Line) => {
    if (open === line.id) setOpen(undefined);
    setEditing(undefined);
    removeLine(held, line);
  };
  const add = (text: string) => {
    const texts = linesIn(text);
    const ids = texts.map(() => freshId("l"));
    return texts.length > 0 && edit(texts.map((one, at) => ({ do: "add", id: ids[at]!, text: one })), { said: texts.length === 1 ? "Line added." : `${countLines(texts.length)} added.`, edits: ids.map((id) => ({ do: "remove", id })) });
  };

  return (
    <div className="ls-page" data-sample={sample || undefined}>
      <Announce>{told}</Announce>
      <div className="ls-head" aria-hidden="true">
        <span>Requirement</span>
        <span>Status and evidence</span>
        <span>Last checked</span>
      </div>
      <ol ref={page} className="ls-lines">
        {spec.lines.map((line) => {
          const verdict = verdicts.get(line.id);
          // What is being edited or read stays, whatever it turns into.
          if (only !== undefined && editing?.id !== line.id && open !== line.id && !(verdict !== undefined && only(verdict.state))) return null;
          const editor = editing?.id === line.id && (
            <Editor
              label={verdict === undefined ? "The heading" : `Line ${number.get(line.id)}`}
              first={editing.from}
              most={LONGEST.line}
              onChange={(text) => forecast(line, text)}
              onSave={(text) => save(line, text)}
              onCancel={() => stop(line.id)}
              hint={risk.length === 0 ? undefined : `Saving takes the proof from ${risk.length === 1 && risk[0] === line.id ? "this line" : linesNamed(risk.map((id) => number.get(id)))}.`}
              extra={verdict === undefined ? <Button look="quiet" onClick={() => remove(line)}>Remove heading</Button> : undefined}
            />
          );
          if (verdict === undefined)
            return (
              <li key={line.id} data-line={line.id} className="ls-heading">
                {editor || (
                  <h3>
                    <button type="button" className="ls-words" onClick={() => setEditing({ id: line.id, from: line.text })} title="Edit">
                      {headingText(line.text)}
                    </button>
                  </h3>
                )}
              </li>
            );
          const busy = checking.has(line.id);
          const needsYou = jobOf(line, held.tasks)?.status === "waiting" && jobOf(line, held.tasks)?.part === "change" && verdict.state !== "proven" && verdict.state !== "yours";
          const said = reason(spec, line, verdict, held.seen, held.tasks);
          return (
            <li
              key={line.id}
              data-line={line.id}
              className="ls-line"
              data-state={verdict.state}
              data-risk={risk.includes(line.id) || undefined}
              data-open={open === line.id || undefined}
              data-busy={busy || undefined}
            >
              <span className="ls-number">{number.get(line.id)}</span>
              <Mark state={verdict.state} />
              <div className="ls-body">
                {editor || (
                  <button type="button" className="ls-words" onClick={() => setEditing({ id: line.id, from: line.text })} title="Edit">
                    {line.text}
                  </button>
                )}
                <button type="button" className="ls-why" aria-expanded={open === line.id} onClick={() => toggle(line.id)}>
                  <strong data-needs={(needsYou && !busy) || undefined}>{busy ? "Checking" : needsYou ? "Needs you" : LABEL[verdict.state]}</strong>
                  <span>{busy ? "Spec Checker is looking for proof." : <Sentence said={said} />}</span>
                  <svg className="ls-more" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 4.5l3 3 3-3" />
                  </svg>
                </button>
                {open === line.id && !aside ? <Details held={held} line={line} verdict={verdict} sample={sample} onRemove={() => remove(line)} onCheck={onCheck === undefined || busy ? undefined : () => onCheck(line)} onStart={busy ? undefined : startOf?.(line)} openTask={openTask} openTeammate={openTeammate} /> : null}
              </div>
              <span className="ls-by">
                {verdict.check === null ? null : (
                  <>
                    <span>{verdict.check.by}</span>
                    <span>{ago(verdict.check.at)}</span>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {sample ? null : <Adder onAdd={add} />}
    </div>
  );
}

/** A field that grows with its words. Enter saves, Esc goes back. */
export function Editor({ label, first, most, onChange, onSave, onCancel, hint, extra }: { label: string; first: string; most: number; onChange?: (text: string) => void; onSave: (text: string) => void; onCancel: () => void; hint?: string; extra?: ReactNode }) {
  const [text, setText] = useState(first);
  const box = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  const fit = () => {
    const node = box.current;
    if (node === null) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  };
  useLayoutEffect(fit, [text]);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.setSelectionRange(first.length, first.length);
    // Esc closes this box and nothing around it.
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || !box.current?.closest(".ls-editor")?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel.current();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", fit);
    };
  }, []);
  const hintId = useId();
  return (
    <div className="ls-editor">
      <textarea
        ref={box}
        rows={1}
        aria-label={label}
        aria-describedby={hintId}
        value={text}
        maxLength={most}
        onChange={(event) => {
          const next = event.target.value.replace(/\n+/g, " ");
          setText(next);
          onChange?.(next);
        }}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (text.trim() !== "") onSave(text);
        }}
      />
      <div className="ls-editor-foot">
        <span id={hintId} role="status" className="ls-hint">
          {hint}
        </span>
        {extra}
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={text.trim() === ""} onClick={() => onSave(text)}>
          Save
        </Button>
      </div>
    </div>
  );
}

function Adder({ onAdd }: { onAdd: (text: string) => boolean }) {
  const [text, setText] = useState("");
  const send = () => {
    if (text.trim() !== "" && onAdd(text)) setText("");
  };
  return (
    <div className="ls-adder">
      <textarea
        rows={Math.min(8, text.split("\n").length)}
        aria-label="Add a line"
        placeholder="Add or paste lines"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      {text.trim() === "" ? null : <Button onClick={send}>Add</Button>}
    </div>
  );
}
