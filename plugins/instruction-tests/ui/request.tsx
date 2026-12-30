/** One saved request: its words, what the answer may draw on, and what a good answer must do. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useClient } from "@flow-state-dev/react";
import { Button, errorText, Loading, newId, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { type Actions, type FromReply, readReply, type ReplyRef, type RequestDraft, savedWords, type Teammate, useDraft, useFinished } from "./api";
import { type Check, checkWords, decide, type Kind, LONGEST, MOST, problemWith, type Saved } from "./rules";
import { Sure } from "./sure";
import { Words } from "./words";

const EMPTY_FORM: RequestDraft = { request: "", material: "", checks: [] };
const ADD: readonly [Kind, string][] = [
  ["judged", "In your own words"],
  ["most", "Word limit"],
  ["least", "Minimum words"],
  ["has", "Must contain"],
  ["lacks", "Must not contain"],
];

export function RequestForm({ teammate, saved, from, actions, onClose }: { teammate: Teammate; saved?: Saved; from?: ReplyRef; actions: Actions; onClose: () => void }) {
  const client = useClient();
  const key = `instruction-tests.request.${client.userId}.${saved?.id ?? from?.reply ?? `new.${teammate.id}`}`;
  const [draft, setDraft] = useDraft<RequestDraft>(key);
  const [reply, setReply] = useState<FromReply | { problem: string } | undefined>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const added = useRef<string>(undefined);
  // The form replaces what was pressed, so the keyboard and a screen reader go on from its title.
  useEffect(() => title.current?.focus(), []);
  const session = from?.session;
  const replyId = from?.reply;
  // The reply it is saved from, read once.
  useEffect(() => {
    if (session === undefined || replyId === undefined) return;
    let gone = false;
    readReply(client, { worker: teammate.id, session, reply: replyId }, teammate.name).then(
      (read) => void (gone || setReply(read)),
      (error: unknown) => void (gone || setReply({ problem: errorText(error) })),
    );
    return () => void (gone = true);
  }, [client, teammate.id, teammate.name, session, replyId]);

  const read = reply !== undefined && "text" in reply ? reply : undefined;
  const form: RequestDraft = draft ?? (saved !== undefined ? saved : read !== undefined ? { ...EMPTY_FORM, request: read.request, material: read.material } : EMPTY_FORM);
  const set = (over: Partial<RequestDraft>) => {
    setProblem(undefined);
    setDraft({ request: form.request, material: form.material, checks: form.checks, base: draft?.base ?? (saved && savedWords(saved)), ...over });
  };
  // Saved again elsewhere after this was begun.
  const stale = saved !== undefined && draft?.base !== undefined && draft.base !== savedWords(saved);
  const leave = () => {
    setDraft(undefined);
    onClose();
  };
  const act = async (make: () => Promise<string | undefined>) => {
    setBusy(true);
    const why = await make();
    setBusy(false);
    if (why === undefined) leave();
    else setProblem(why);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const checks = form.checks.map((one) => ({ ...one, words: one.words.trim() }));
    const why = problemWith(form.request, checks, form.material);
    if (why !== undefined) return setProblem(why);
    void act(() => actions.save({ id: saved?.id ?? newId("request"), worker: teammate.id, request: form.request.trim(), material: form.material.trim(), checks, reply: saved?.reply ?? from?.reply ?? null }));
  };
  const addCheck = (kind: Kind) => {
    const id = newId("check");
    added.current = id;
    set({ checks: [...form.checks, { id, kind, words: "", count: kind === "most" ? 100 : kind === "least" ? 50 : null }] });
  };

  if (from !== undefined && saved === undefined && reply === undefined) return <Loading label="Reading the reply" />;
  return (
    <form className="it-stack" onSubmit={submit} noValidate>
      <div className="it-head">
        <Button look="quiet" className="it-back" onClick={onClose}>
          ← {teammate.name}
        </Button>
        <h2 ref={title} tabIndex={-1}>
          {saved !== undefined ? "Edit this request" : from !== undefined ? "Save this reply as a test" : "Add a request"}
        </h2>
        <p className="it-dim">
          {from !== undefined ? `Say what a good answer must do. Every time you test a change to ${teammate.name}, it answers this again.` : `Something you really ask ${teammate.name}. It is answered again each time you test a change.`}
        </p>
      </div>
      {reply !== undefined && "problem" in reply ? <Problem>{`${reply.problem} You can still write the request yourself.`}</Problem> : null}
      {read === undefined ? null : (
        <section className="it-reply" aria-label={`${teammate.name}'s reply`}>
          <span className="it-label">The reply you got</span>
          <div className="it-scroll" tabIndex={0} role="group" aria-label="The reply's words">
            <Words>{read.text}</Words>
          </div>
        </section>
      )}
      <div className="it-field-group">
        <label htmlFor="it-request">Request</label>
        {saved === undefined && from === undefined && form.request === "" ? <Ideas teammate={teammate} onPick={(request) => set({ request })} /> : null}
        <textarea id="it-request" className="wsp-field" rows={3} value={form.request} maxLength={LONGEST.request} placeholder={`What you ask ${teammate.name}`} onChange={(event) => set({ request: event.target.value })} />
      </div>
      <div className="it-field-group">
        <label htmlFor="it-material">Facts the answer needs</label>
        <p className="it-dim" id="it-material-hint">
          In a test, {teammate.name} can't open files, search or remember. Paste any prices, dates or notes it needs.
        </p>
        <textarea id="it-material" aria-describedby="it-material-hint" className="wsp-field" rows={form.material === "" ? 2 : 8} value={form.material} onChange={(event) => set({ material: event.target.value })} />
      </div>
      <fieldset className="it-field-group">
        <legend>What a good answer must do</legend>
        {form.checks.length === 0 ? <p className="it-dim">Add at least one. A model decides the ones in your own words, and the rest are counted exactly.</p> : null}
        <ul className="it-checks-edit">
          {form.checks.map((check, at) => (
            <CheckRow
              key={check.id}
              check={check}
              focus={added.current === check.id}
              reply={read?.text}
              onChange={(next) => set({ checks: form.checks.map((one) => (one.id === check.id ? next : one)) })}
              onRemove={() => {
                set({ checks: form.checks.filter((one) => one.id !== check.id) });
                document.getElementById(at === 0 ? "it-add-judged" : `it-check-${form.checks[at - 1]!.id}`)?.focus();
              }}
            />
          ))}
        </ul>
        {form.checks.some((one) => one.kind === "has" || one.kind === "lacks") ? <p className="it-dim">These look for the exact words. “refund” doesn't find “refunds” or “refunded”: add a check for each, or say it in your own words.</p> : null}
        {form.checks.length >= MOST.checks ? null : (
          <div className="it-chips" role="group" aria-label="Add a check">
            {ADD.map(([kind, label]) => (
              <button key={kind} id={`it-add-${kind}`} type="button" onClick={() => addCheck(kind)}>
                <span aria-hidden>+ </span>
                {label}
              </button>
            ))}
          </div>
        )}
      </fieldset>
      {stale ? (
        <div className="wsp-note">
          <span>This request was changed after you started editing it. Saving replaces it with what you see here.</span>
          <Button onClick={() => setDraft(undefined)}>Show the saved one</Button>
        </div>
      ) : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="it-actions">
        <Button type="submit" look="primary" disabled={busy}>
          {saved === undefined ? "Save request" : "Save changes"}
        </Button>
        <Button onClick={leave} disabled={busy}>
          Cancel
        </Button>
        {saved === undefined ? null : (
          <Sure className="it-end" busy={busy} onSure={() => void act(() => actions.remove(saved.id))}>
            Remove request
          </Sure>
        )}
      </div>
    </form>
  );
}

function Ideas({ teammate, onPick }: { teammate: Teammate; onPick: (request: string) => void }) {
  const finished = useFinished(teammate.id);
  const ideas = finished.length > 0 ? finished : teammate.suggestions.slice(0, 3).map((words) => ({ title: words, words }));
  if (ideas.length === 0) return null;
  return (
    <div className="it-chips" role="group" aria-label={finished.length > 0 ? `Tasks ${teammate.name} finished` : `Things ${teammate.name} does`}>
      {ideas.map((one) => (
        <button key={one.words} type="button" onClick={() => onPick(one.words)}>
          {one.title}
        </button>
      ))}
    </div>
  );
}

const LABELS: Readonly<Record<Kind, [before: string, after: string, placeholder: string]>> = {
  most: ["At most", "words", ""],
  least: ["At least", "words", ""],
  has: ["Contains", "", "the exact words"],
  lacks: ["Doesn't contain", "", "the exact words"],
  judged: ["The answer", "", "names a price"],
};
function CheckRow({ check, focus, reply, onChange, onRemove }: { check: Check; focus: boolean; reply?: string; onChange: (check: Check) => void; onRemove: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  // A check just added is there to be filled in.
  useEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  const [before, after, placeholder] = LABELS[check.kind];
  const counts = check.kind === "most" || check.kind === "least";
  const ready = counts ? check.count !== null : check.words.trim() !== "";
  const met = reply === undefined || !ready || check.kind === "judged" ? undefined : decide(check, reply).met;
  return (
    <li>
      <label htmlFor={`it-check-${check.id}`}>{before}</label>
      <input
        ref={field}
        id={`it-check-${check.id}`}
        className="wsp-field"
        data-counts={counts || undefined}
        {...(counts ? { type: "number", min: 1, max: 10_000, inputMode: "numeric" as const } : { type: "text", maxLength: LONGEST.words, placeholder })}
        value={counts ? (check.count ?? "") : check.words}
        onChange={(event) => onChange(counts ? { ...check, count: event.target.value === "" ? null : Number(event.target.value) } : { ...check, words: event.target.value })}
      />
      {after === "" ? null : <span>{after}</span>}
      {met === undefined ? null : (
        <span className="it-met" data-met={met}>
          {met ? "This reply passes" : "This reply fails"}
        </span>
      )}
      <Button look="quiet" aria-label={`Remove check: ${ready ? checkWords(check) : before}`} onClick={onRemove}>
        Remove
      </Button>
    </li>
  );
}
