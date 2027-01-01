/** What the hub does by itself, and getting things in and out: files, and other programs that keep things in the hub. */
import { type ChangeEvent, useState } from "react";
import { Button, errorText, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { copy, endpoint, PAGE, useEverything, useHubPage, useServed } from "./api";
import { fileNames, type FileCapture, type FileNote, fromInbox, fromMarkdown, save, toMarkdown, zip } from "./files";
import { dayOf, LONGEST, many, MOST } from "./rules";

/** What goes in one request. */
const AT_ONCE = 50;

export function More({ refresh }: { refresh: () => void }) {
  return (
    <>
      <ByItself />
      <Files refresh={refresh} />
      <Programs />
    </>
  );
}

function ByItself() {
  const { hub, act, busy } = useHubPage();
  const { desk, overview } = hub;
  const turn = (what: "listen" | "tell", on: boolean, name: string, says: string) => (
    <label className="kh-switch">
      <input type="checkbox" checked={on} disabled={busy} onChange={(event) => void act("edit", { do: what, on: event.target.checked })} />
      <span>
        <strong>{name}</strong>
        <small>{says}</small>
      </span>
    </label>
  );
  return (
    <section className="kh-panel" aria-label="By itself">
      <h3>By itself</h3>
      {turn("listen", desk.listen, "Listen to conversations and tasks", `Once an hour a model looks at what finished, one at a time, and keeps what you will want again. At most ${MOST.looks} a day. What looks like a password or a key is never kept.`)}
      {turn("tell", desk.tell, "Tell the team what the hub covers", "Every teammate starts with the topics and the names of your notes, and asks the Librarian for the rest.")}
      {overview === "" ? null : (
        <details>
          <summary>What the team is told</summary>
          <pre className="kh-told" tabIndex={0}>{overview}</pre>
        </details>
      )}
    </section>
  );
}

function Files({ refresh }: { refresh: () => void }) {
  const run = useRun(PAGE);
  const everything = useEverything();
  const { hub } = useHubPage();
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const work = async (what: () => Promise<string>) => {
    setBusy(true);
    setSaid("");
    try {
      setSaid(await what());
    } catch (error) {
      setSaid(errorText(error));
    } finally {
      refresh();
      setBusy(false);
    }
  };
  const take = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length === 0) return;
    void work(async () => {
      const notes: FileNote[] = [];
      const captures: FileCapture[] = [];
      const unread: string[] = [];
      for (const file of files) {
        try {
          const text = await file.text();
          if (/\.json$/i.test(file.name)) captures.push(...fromInbox(text).filter((one) => one.text.trim() !== "" && one.text.length <= LONGEST.text));
          else {
            const note = fromMarkdown(file.name, text);
            if (note.body.length > LONGEST.body) unread.push(file.name);
            else notes.push({ ...note, title: note.title.slice(0, 400), about: note.about.slice(0, 2_000), tags: note.tags.slice(0, 50).map((tag) => tag.slice(0, 200)) });
          }
        } catch {
          unread.push(file.name);
        }
      }
      const sum = { notes: 0, captures: 0, skipped: 0 };
      for (let at = 0; at < Math.max(notes.length, captures.length); at += AT_ONCE) {
        const done = await run<typeof sum>("import", { notes: notes.slice(at, at + AT_ONCE), captures: captures.slice(at, at + AT_ONCE) });
        for (const key of ["notes", "captures", "skipped"] as const) sum[key] += done[key];
      }
      return [
        `Took in ${[many(sum.notes, "note"), ...(sum.captures > 0 ? [many(sum.captures, "capture")] : [])].join(" and ")}.`,
        sum.skipped > 0 ? `${sum.skipped} ${sum.skipped === 1 ? "was" : "were"} here already.` : "",
        unread.length > 0 ? `Couldn’t read ${unread.slice(0, 3).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more` : ""}.` : "",
      ].filter(Boolean).join(" ");
    });
  };
  const give = () =>
    work(async () => {
      const notes = await everything();
      const names = fileNames(notes.map((one) => one.title));
      save(`knowledge-hub-${dayOf(Date.now())}.zip`, zip(notes.map((one, i) => ({ name: names[i]!, text: toMarkdown(one) }))), "application/zip");
      return `Saved ${many(notes.length, "note")}.`;
    });
  const any = hub.notes.some((one) => !one.sample);
  return (
    <section className="kh-panel" aria-label="Files">
      <h3>Files</h3>
      <p>Take in Markdown notes, from Obsidian for one, or the saved inbox of an earlier Knowledge Hub (JSON). A note whose title is here already stays as it is.</p>
      <span className="kh-acts">
        <label className="wsp-btn" data-disabled={busy || undefined}>
          Import files
          <input type="file" multiple accept=".md,.markdown,.txt,.json" className="wsp-hidden" disabled={busy} onChange={take} />
        </label>
        <Button disabled={busy || !any} onClick={() => void give()}>
          Export all notes
        </Button>
      </span>
      {said === "" ? null : <p role="status">{said}</p>}
    </section>
  );
}

function Programs() {
  const served = useServed();
  const [copied, setCopied] = useState<string>();
  const address = endpoint();
  const rule = [
    "Use the knowledge-hub tools throughout the conversation.",
    "1. When a conversation of substance begins, call create_conversation once with what it is about, and reuse its conversationId.",
    "2. As soon as I state a thought, decision, preference, goal, task or lesson, call log_activity with my own words as content and what we were discussing as situation. One call for each.",
    "3. Don't log routine commands or replies. Never let logging hold up what I asked for.",
    "4. When I refer to something decided or known, call search_notes and read_note before you answer.",
  ].join("\n");
  const part = (label: string, text: string) => (
    <div className="kh-copy">
      <span>{label}</span>
      <pre tabIndex={0}>{text}</pre>
      <Button onClick={() => void copy(text).then((ok) => setCopied(ok ? label : undefined))}>{copied === label ? "Copied" : "Copy"}</Button>
    </div>
  );
  return (
    <section className="kh-panel" aria-label="Other programs">
      <h3>Other programs</h3>
      <p>Claude, Cursor and other programs that speak MCP can keep what you say to them here, and look up your notes.</p>
      {served === undefined ? null : served ? (
        <>
          {part("Address", address)}
          {part("What to tell the program", rule)}
          <p className="kh-quiet">Any program on this computer that knows the address can read and add notes.</p>
        </>
      ) : (
        <p className="kh-quiet">This version of Workstation doesn’t open plugins to other programs yet. Everything else works without it.</p>
      )}
    </section>
  );
}
