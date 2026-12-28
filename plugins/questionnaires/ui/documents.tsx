/** The documents drafts are written from. */
import { useState } from "react";
import { useAct, useSendPdf } from "./api";
import type { Home } from "./shapes";
import { dayText, Field, plural, Twice, useDoing } from "./bits";
import { readWord } from "./files";
import { begunName } from "./load";
import type { Go } from "./places";
import { Button } from "./shared/parts";
import { newId } from "./shared/page";

const ACCEPT = ".pdf,.docx,.md,.txt";

export function Documents({ home, refresh, go }: { home: Home; refresh: () => void; go: Go }) {
  const act = useAct();
  const sendPdf = useSendPdf();
  const { doing, run, said } = useDoing();
  const [pasting, setPasting] = useState(false);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const { documents, answers } = home.library;

  const add = async (file: File, id: string) => {
    if (/\.pdf$/i.test(file.name)) await sendPdf(id, file);
    else if (/\.docx$/i.test(file.name)) await act("putDocument", { id, name: file.name, text: await readWord(new Uint8Array(await file.arrayBuffer())) });
    else if (/\.(md|txt|markdown)$/i.test(file.name)) await act("putDocument", { id, name: file.name, text: await file.text() });
    else throw new Error(`${file.name} can’t be read. Use a PDF, Word, Markdown or text file.`);
    refresh();
  };
  const choose = (label: string, id?: string) => (
    <label className="qn-btn qn-file" data-look={id === undefined ? "primary" : undefined} aria-disabled={doing !== undefined}>
      {doing === (id ?? "add") ? "Reading" : label}
      <input
        type="file"
        accept={ACCEPT}
        multiple={id === undefined}
        disabled={doing !== undefined}
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          void run(id ?? "add", async () => {
            // One at a time, so a file that can't be read names itself and the ones before it stay.
            for (const file of files) await add(file, id ?? documents.find((one) => one.name === file.name)?.id ?? newId("d"));
          });
        }}
      />
    </label>
  );
  return (
    <>
      <div className="qn-head">
        <p className="qn-quiet qn-intro">Policies, past proposals, product notes: what a colleague would look in. When you look for answers, your team’s model reads them, and every draft shows the sentence it rests on.</p>
        <div className="qn-actions">
          <Button onClick={() => setPasting(!pasting)} aria-expanded={pasting}>
            Paste text
          </Button>
          {choose("Add files")}
        </div>
      </div>
      {said}
      {begunName() === undefined ? null : (
        <div className="qn-note">
          <span>“{begunName()}” is chosen and not loaded yet.</span>
          <Button onClick={() => go({ at: "load", into: "form" })}>Go back to it</Button>
        </div>
      )}
      {pasting ? (
        <section className="qn-card qn-stack">
          <Field label="Name">{(id) => <input id={id} className="qn-field" value={name} maxLength={300} onChange={(event) => setName(event.target.value)} />}</Field>
          <Field label="Text">{(id) => <textarea id={id} rows={7} className="qn-field" value={text} onChange={(event) => setText(event.target.value)} />}</Field>
          <div className="qn-actions">
            <Button
              look="primary"
              disabled={doing !== undefined || name.trim() === "" || text.trim() === ""}
              onClick={() =>
                void run("paste", async () => {
                  await act("putDocument", { id: newId("d"), name: name.trim(), text });
                  refresh();
                  setPasting(false);
                  setName("");
                  setText("");
                })
              }
            >
              Add document
            </Button>
          </div>
        </section>
      ) : null}
      {documents.length === 0 ? (
        <p className="qn-empty">No documents yet. Add your security policy first: most questions are in it.</p>
      ) : (
        <ul className="qn-plain qn-rows">
          {documents.map((one) => {
            const used = answers.filter((answer) => answer.source?.doc === one.id);
            const lost = used.filter((answer) => answer.lost).length;
            return (
              <li key={one.id} className="qn-document">
                <div>
                  <strong>{one.name}</strong>
                  <span>
                    {[`${Math.max(1, Math.round(one.length / 6)).toLocaleString()} words`, `added ${dayText(one.at)}`, used.length === 0 ? "" : `behind ${plural(used.length, "answer")}`].filter(Boolean).join(" · ")}
                    {lost === 0 ? null : <em> {plural(lost, "answer")} lost {lost === 1 ? "its" : "their"} source here</em>}
                  </span>
                </div>
                <div className="qn-actions">
                  {choose("Replace", one.id)}
                  <Twice disabled={doing !== undefined} sure={used.length === 0 ? "Remove it" : `Remove it, and review ${plural(used.length, "answer")}`} onSure={() => void run("remove", async () => (await act("removeDocument", { id: one.id }), refresh()))}>
                    Remove
                  </Twice>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
