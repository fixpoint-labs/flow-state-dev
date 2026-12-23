/** A teammate's reply on its way to the board: as one piece of evidence, or for Analyst to check. */
import { useState } from "react";
import { type Held, useAnalyst } from "./api";
import { useEscape } from "./focus";
import type { HeldReply } from "./held-reply";
import { TooLong, tooLong } from "./field";
import { freshId, LONGEST } from "./rules";
import { useLive } from "./shared/page";
import { Button, Problem } from "./shared/parts";

/** The start of a reply without its Markdown marks, cut at a word. */
export function opening(text: string, most: number): string {
  const plain = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length <= most ? plain : `${plain.slice(0, most - 1).replace(/\s\S*$/, "")}…`;
}

/** What the user had marked, when it is part of this reply and not of something else on the page. */
const marked = ({ picked, text }: HeldReply): string => (opening(text, Infinity).includes(opening(picked, Infinity)) ? picked : "");

export function FromReply({ held, reply, onDone }: { held: Held; reply: HeldReply; onDone: (question: string | undefined) => void }) {
  const { questions } = held.board;
  const open = questions.filter((question) => question.decision === null);
  const { value: team } = useLive<{ id: string; name: string | null }[]>("workforce-roster", "roster");
  const from = team?.find((one) => one.id === reply.workerId)?.name ?? "A teammate";
  const [target, setTarget] = useState("");
  const [fresh] = useState(() => freshId("q"));
  const [title, setTitle] = useState("");
  const [first] = useState(() => opening(marked(reply) || reply.text, LONGEST.evidence));
  const [text, setText] = useState(first);
  const form = useEscape(title !== "" || text !== first);
  const id = target === "" ? fresh : target;
  const analyst = useAnalyst(id);
  const ready = target !== "" || (title.trim() !== "" && !tooLong(title, LONGEST.question));
  const opens = target === "" ? [{ do: "open" as const, id, text: title }] : [];
  const add = () => {
    if (held.edit([...opens, { do: "addEvidence", question: id, evidence: { id: freshId("e"), text, source: `${from}'s reply`, by: from.slice(0, 40) } }])) onDone(id);
  };
  const check = () => {
    const text = reply.text.length <= LONGEST.reply ? reply.text : `${reply.text.slice(0, LONGEST.reply - 20)}… (cut here)`;
    if (!held.edit([...opens, { do: "bringReply", question: id, reply: { from, text } }])) return;
    // Sent once it is stored, so that Analyst finds it.
    analyst.checkReply(held.settled());
    onDone(id);
  };
  return (
    <form
      ref={form}
      className="eb-form"
      aria-label="Weigh this reply"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) check();
      }}
    >
      <h2>Weigh what {from} said</h2>
      <blockquote className="eb-quote">{opening(reply.text, 400)}</blockquote>
      <label>
        Which question is it about?
        <select className="eb-field" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">A new question</option>
          {open.map((question) => (
            <option key={question.id} value={question.id}>
              {question.text}
            </option>
          ))}
        </select>
      </label>
      {target !== "" ? null : (
        <label>
          The question
          <input className="eb-field" autoFocus placeholder="Which… or why did…" value={title} onChange={(event) => setTitle(event.target.value)} />
          <TooLong text={title} most={LONGEST.question} />
        </label>
      )}
      <div className="eb-choice">
        <div>
          <h3>Have Analyst check it</h3>
          <p className="eb-soft">Analyst lists the other possible answers, looks for sources, and adds what speaks for and against.</p>
          <Button type="submit" look="primary" disabled={!ready}>
            Check this reply
          </Button>
        </div>
        <div>
          <h3>Or add it yourself</h3>
          <textarea className="eb-field" aria-label="The evidence" rows={3} value={text} onChange={(event) => setText(event.target.value)} />
          <TooLong text={text} most={LONGEST.evidence} />
          <Button disabled={!ready || text.trim() === "" || tooLong(text, LONGEST.evidence)} onClick={add}>
            Add as weak evidence
          </Button>
        </div>
      </div>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      <Button look="quiet" className="eb-start" onClick={() => onDone(undefined)}>
        Not now
      </Button>
    </form>
  );
}
