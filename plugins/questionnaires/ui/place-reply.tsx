/** Put a teammate's reply down as the draft answer to one open question. It still needs approving. */
import { useState } from "react";
import { Button, Loading } from "@flow-state-dev/workstation/plugin-ui";
import { heldReply, useAct, useOne } from "./api";
import type { Home } from "./shapes";
import { Field, useDoing } from "./bits";
import type { Go } from "./places";

export function PlaceReply({ home, go }: { home: Home; go: Go }) {
  const open = home.questionnaires.filter((one) => one.sentAt === null && one.gaps + one.todo > 0);
  const [id, setId] = useState(open[0]?.id ?? "");
  const text = heldReply();
  if (open.length === 0 || text === "")
    return (
      <>
        <p className="qn-quiet">No question is waiting for an answer.</p>
        <div className="qn-actions">
          <Button onClick={() => go({ at: "forms" })}>See your questionnaires</Button>
        </div>
      </>
    );
  return (
    <>
      <div className="qn-head">
        <h2>Which question does this answer?</h2>
      </div>
      <blockquote className="qn-reply">{text.length > 400 ? `${text.slice(0, 399)}…` : text}</blockquote>
      {open.length === 1 ? null : (
        <Field label="Questionnaire">
          {(field) => (
            <select id={field} className="wsp-field" value={id} onChange={(event) => setId(event.target.value)}>
              {open.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.customer === "" ? one.name : `${one.customer}, ${one.name}`}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Questions key={id} id={id} text={text} go={go} />
    </>
  );
}
function Questions({ id, text, go }: { id: string; text: string; go: Go }) {
  const { value } = useOne(id);
  const act = useAct();
  const { doing, run, said } = useDoing();
  if (value?.questionnaire == null) return <Loading />;
  return (
    <>
      {said}
      <ul className="qn-plain qn-rows">
        {value.questionnaire.items
          .filter((item) => item.status === "gap" || item.status === "todo")
          .map((item) => (
            <li key={item.id}>
              <button type="button" className="qn-pick" disabled={doing !== undefined} onClick={() => void run("write", async () => (await act("write", { questionnaire: id, item: item.id, choice: null, answer: text, by: "reply" }), go({ at: "form", id, item: item.id })))}>
                {item.question}
              </button>
            </li>
          ))}
      </ul>
    </>
  );
}
