/** The spec as a page: every line with its mark and the reason for it, threads between lines that lean on each other, and editing in place. */
import { type CSSProperties, type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Held } from "./api";
import { Details } from "./details";
import { apply, freshId, headingText, isHeading, jobOf, judge, type Line, linesIn, LONGEST, lost, numbers, Refused, type State } from "./rules";
import type { Links } from "./shared/page";
import { Announce, Button } from "./shared/parts";
import { type Said, LABEL, lines as countLines, linesNamed, reason } from "./words";

const SHAPE: Record<State, ReactNode> = {
  proven: <path d="M6.5 11.5l3 3 6-7" />,
  yours: <path d="M6.5 11.5l3 3 6-7" />,
  broken: <path d="M7.5 7.5l7 7M14.5 7.5l-7 7" />,
  open: null,
};
const Mark = ({ state, was }: { state: State; was: boolean }) => (
  <svg className="ls-mark" data-state={state} viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="11" cy="11" r="9.5" />
    {was ? SHAPE.proven : SHAPE[state]}
  </svg>
);
export const Sentence = ({ said }: { said: Said }) => <>{said.map((part, at) => (typeof part === "string" ? part : <code key={at} data-extra={part.extra}>{part.code}</code>))}</>;

export function Document({ held, sample = false, checking, tryText, onCheck, openTask, openTeammate }: { held: Held; sample?: boolean; checking: ReadonlySet<string>; tryText?: ReactNode; /** Have Prover look at one line again. Missing while it can't. */ onCheck?: (line: Line) => void } & Links) {
  const { spec, verdicts, edit, undo, undone } = held;
  // With the words as they stood when editing began: another window may change them meanwhile.
  const [editing, setEditing] = useState<{ readonly id: string; readonly from: string }>();
  const [open, setOpen] = useState<string>();
  const [risk, setRisk] = useState<readonly string[]>([]);
  const [near, setNear] = useState<string>();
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

  // The changed line goes to the top when the foot of the sheet would cover what it cost.
  const struck = undo !== undefined && undo.lost.length > 0 ? undo.n : undefined;
  useEffect(() => {
    if (struck === undefined) return;
    const line = (id: string | null) => page.current?.querySelector<HTMLElement>(`[data-line="${id}"]`);
    const foot = page.current?.closest(".ls-case")?.querySelector(".ls-todo")?.getBoundingClientRect().top;
    if (foot !== undefined && undo!.lost.some((id) => (line(id)?.getBoundingClientRect().bottom ?? 0) > foot)) line(undo!.from)?.scrollIntoView?.({ block: "start" });
  }, [struck]);

  // A line that lost its proof turns after the one that changed, in order, so the eye can follow.
  const lag = (id: string) => (undo === undefined || !undo.lost.includes(id) || undo.from === id ? 0 : 1 + undo.lost.filter((one) => one !== undo.from).indexOf(id));
  const words = (id: string) => page.current?.querySelector<HTMLElement>(`[data-line="${id}"] .ls-words`);
  const stop = (id: string) => {
    setEditing(undefined);
    setRisk([]);
    requestAnimationFrame(() => words(id)?.focus({ preventScroll: true }));
  };
  const toggle = (id: string) => {
    setOpen(open === id ? undefined : id);
    // Clear of what stays at the foot of the sheet.
    if (open !== id) requestAnimationFrame(() => page.current?.querySelector(`[data-line="${id}"]`)?.scrollIntoView?.({ block: "nearest" }));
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
    setOpen(undefined);
    setEditing(undefined);
    edit([{ do: "remove", id: line.id }], { said: isHeading(line.text) ? "Heading removed." : `Line ${number.get(line.id)} removed.`, edits: [{ do: "restore", id: line.id }] });
  };
  const add = (text: string) => {
    const texts = linesIn(text);
    const ids = texts.map(() => freshId("l"));
    return texts.length > 0 && edit(texts.map((one, at) => ({ do: "add", id: ids[at]!, text: one })), { said: texts.length === 1 ? "Line added." : `${countLines(texts.length)} added.`, edits: ids.map((id) => ({ do: "remove", id })) });
  };

  return (
    <div className="ls-page" data-sample={sample || undefined}>
      <Announce>{told}</Announce>
      <Threads held={held} page={page} near={editing?.id ?? near ?? open} risk={risk} />
      <ol ref={page} className="ls-lines" onPointerLeave={() => setNear(undefined)}>
        {spec.lines.map((line) => {
          const verdict = verdicts.get(line.id);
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
          // The change on screen took its proof: it keeps a trace of its green until the next one.
          const was = undo?.lost.includes(line.id) === true && verdict.state === "open";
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
              data-was={was || undefined}
              data-busy={busy || undefined}
              style={{ "--lag": lag(line.id) } as CSSProperties}
              onPointerEnter={() => setNear(line.id)}
              onFocus={() => setNear(line.id)}
            >
              <span className="ls-side">
                <Mark state={verdict.state} was={was} />
                <span className="ls-number">{number.get(line.id)}</span>
              </span>
              <div className="ls-body">
                {editor || (
                  <button type="button" className="ls-words" onClick={() => setEditing({ id: line.id, from: line.text })} title="Edit">
                    {line.text}
                  </button>
                )}
                <button type="button" className="ls-why" aria-expanded={open === line.id} onClick={() => toggle(line.id)}>
                  <strong data-needs={(needsYou && !busy) || undefined}>{busy ? "Checking" : needsYou ? "Needs you" : LABEL[verdict.state]}</strong>
                  <span>{busy ? "Prover is looking for proof." : <Sentence said={said} />}</span>
                  <svg className="ls-more" viewBox="0 0 12 12" aria-hidden="true">
                    <path d="M3 4.5l3 3 3-3" />
                  </svg>
                </button>
                {open === line.id ? <Details held={held} line={line} verdict={verdict} sample={sample} onRemove={() => remove(line)} onCheck={onCheck === undefined || busy ? undefined : () => onCheck(line)} openTask={openTask} openTeammate={openTeammate} /> : null}
                {tryText !== undefined && line.id === "limit" && editing?.id !== line.id ? tryText : null}
              </div>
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
    // Heard before the sheet, which Esc would close.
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
        placeholder="Add a line, or paste several"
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

type Thread = { readonly key: string; readonly from: string; readonly to: string; readonly d: string };
/** Thin threads in the margin, from each line to the lines it leans on. The same is said in words in the line's details. */
function Threads({ held, page, near, risk }: { held: Held; page: { readonly current: HTMLOListElement | null }; near: string | undefined; risk: readonly string[] }) {
  const { spec, undo } = held;
  const [threads, setThreads] = useState<readonly Thread[]>([]);
  const measure = useCallback(() => {
    const list = page.current;
    if (list === null) return;
    const at = (id: string) => {
      const mark = list.querySelector(`[data-line="${id}"] .ls-mark`)?.getBoundingClientRect();
      return mark === undefined ? undefined : mark.top + mark.height / 2 - list.getBoundingClientRect().top;
    };
    const next = spec.lines.flatMap((line) =>
      line.leans.flatMap((on): Thread[] => {
        const [a, b] = [at(on), at(line.id)];
        if (a === undefined || b === undefined) return [];
        const out = 24 - Math.min(20, 9 + Math.abs(b - a) / 22);
        return [{ key: `${line.id}-${on}`, from: on, to: line.id, d: `M24 ${a}C${out} ${a} ${out} ${a} ${out} ${a + (b - a) * 0.3}L${out} ${b - (b - a) * 0.3}C${out} ${b} ${out} ${b} 24 ${b}` }];
      }),
    );
    setThreads((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, [page, spec.lines]);
  useLayoutEffect(measure);
  useEffect(() => {
    const list = page.current;
    if (list === null || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(list);
    return () => watch.disconnect();
  }, [measure, page]);
  return (
    <svg className="ls-threads" aria-hidden="true">
      {threads.map(({ key, from, to, d }) => (
        <g key={key} data-near={near === from || near === to || undefined} data-risk={(risk.includes(to) && near === from) || undefined}>
          <path d={d} />
          {undo?.from === from && undo.lost.includes(to) ? <path key={undo.n} className="ls-pulse" d={d} pathLength={1} /> : null}
        </g>
      ))}
    </svg>
  );
}
