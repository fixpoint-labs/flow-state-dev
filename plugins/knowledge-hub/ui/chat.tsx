/** The user's one ongoing conversation with the Librarian, beside the page: Workstation's chat, with a button to each note an answer names. */
import { createContext, useContext, useMemo, useState } from "react";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { ClientHttpError } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { Chat, Loading, useRun, useTeam } from "@flow-state-dev/workstation/plugin-ui";
import { LIBRARIAN, PAGE, useHubPage } from "./api";
import { aboutNote, besideNote } from "./rules";

const Open = createContext<(id: string) => void>(() => {});
/** The notes the answer over it names. One deleted since says so on its page. */
function Named({ item }: { item: { value: { notes: readonly { id: string; title: string }[] } } }) {
  const open = useContext(Open);
  return (
    <div className="kh-named">
      {item.value.notes.map((one) => (
        <button key={one.id} type="button" onClick={() => open(one.id)}>
          {one.title}
        </button>
      ))}
    </div>
  );
}
const CARDS = { "knowledge-hub:named": Named };
const TOOLS = {
  lookUpNotes: ["looking through your notes", "looked through your notes"],
  readNote: ["reading a note", "read a note"],
  keepWhatUserSaid: ["keeping what you said", "kept what you said"],
} as const;
const readSent = (text: string) => {
  const { about, words } = aboutNote(text);
  return { about: about === undefined ? undefined : `About “${about}”`, words };
};

/** `beside` is the title of the note on the page. `onOpen` shows a note there. */
export function LibrarianChat({ beside, onOpen }: { beside: string | undefined; onOpen: (id: string) => void }) {
  const client = useClient();
  const run = useRun(PAGE);
  const workforce = useMemo(() => createWorkforceClient(client), [client]);
  const { hub } = useHubPage();
  const team = useTeam();
  /** The conversation just begun, until the hub was read again. */
  const [begun, setBegun] = useState<string>();
  const [left, setLeft] = useState<string>();
  const session = begun ?? hub.desk.chat ?? undefined;
  const about = beside === left ? undefined : beside;
  const say = async (words: string) => {
    const message = about === undefined ? words : besideNote(about, words);
    const begin = async (gone: string | null) => {
      const made = await workforce.startSession(LIBRARIAN);
      const { id } = await run<{ id: string }>("edit", { do: "talk", session: made.id, gone });
      setBegun(id);
      return workforce.send(id, message, { stream: true });
    };
    if (session === undefined) return begin(null);
    try {
      return await workforce.send(session, message, { stream: true });
    } catch (error) {
      // Deleted in a list of conversations: the next words begin a new one.
      if (error instanceof ClientHttpError && error.status === 404) return begin(session);
      throw error;
    }
  };
  // Until the team is read, the chat would say that the Librarian isn't on it.
  if (team === undefined) return <Loading />;
  return (
    <Open.Provider value={onOpen}>
      <Chat
        worker={LIBRARIAN}
        sessionId={session}
        draftId={PAGE}
        onSend={say}
        files={false}
        cards={CARDS}
        toolWords={TOOLS}
        readSent={readSent}
        placeholder="Ask about your notes"
        about={
          about === undefined ? undefined : (
            <span className="kh-beside">
              <span>About “{about}”</span>
              <button type="button" aria-label="Ask about all notes instead" onClick={() => setLeft(about)}>
                ×
              </button>
            </span>
          )
        }
        empty={
          <div className="kh-hello">
            <strong>Ask the Librarian</strong>
            <p>It looks things up in your notes, says why you decided something, and shows you where that is written. Tell it something new and it keeps your words.</p>
          </div>
        }
      />
    </Open.Provider>
  );
}
