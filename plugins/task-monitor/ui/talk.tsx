/** The one conversation with Session Analyst, beside the page. What it writes down opens on the page. */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { FileContent } from "@flow-state-dev/core/items";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { Button, Chat, Loading, Problem, errorText, type WorkstationCardProps } from "@flow-state-dev/workstation/plugin-ui";
import { useClient } from "@flow-state-dev/react";
import CaseCard from "./case-card";
import { ANALYST, aboutCase, type Case, caseIn, line } from "./rules";

const FIRST = ["What went wrong most this week, and what would fix it?", "Read my last conversation with Chief of Staff and tell me what it could have done better", "Which problems come from the app itself rather than from a teammate?"];
const TOOLS = {
  listTaskProblems: ["looking at the problems", "looked at the problems"],
  findSessions: ["looking for the conversation", "looked for the conversation"],
  readSession: ["reading the conversation", "read the conversation"],
  readTeammate: ["reading the teammate’s instructions", "read the teammate’s instructions"],
  readAppCode: ["having the code read", "had the code read"],
  writeRecommendation: ["writing it down", "wrote it down"],
} as const;

const Page = createContext<{ cases: readonly Case[]; open: (id: string) => void }>({ cases: [], open: () => {} });
/** The same card as in any conversation, but it opens the finding on the page it is beside. */
function Card(props: WorkstationCardProps<{ id: string }>) {
  const { open } = useContext(Page);
  return <CaseCard {...props} openSheet={(_sheet, id) => open(id!)} />;
}
const CARDS = { "task-monitor:case": Card };
function About({ id }: { id: string }) {
  const one = useContext(Page).cases.find((each) => each.id === id);
  return <>About {one === undefined ? "something found out earlier" : `“${line(one.finding?.summary ?? one.title, 90)}”`}</>;
}
const readSent = (text: string) => {
  const { id, words } = caseIn(text);
  return id === undefined ? { words } : { about: <About id={id} />, words };
};

/** `about` is the finding the next message is about, and `called` counts the times the page called for the box. */
export function Talk({ cases, about, onAbout, called, onOpen }: { cases: readonly Case[]; about: string | undefined; onAbout: (id: string | undefined) => void; called: number; onOpen: (id: string) => void }) {
  const client = useClient();
  const [session, setSession] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [first, setFirst] = useState({ text: "", n: 0 });
  // The conversation is found by the teammate alone, so it is the one from before this page had it.
  const find = useCallback(() => {
    setProblem(undefined);
    createWorkforceClient(client).ensureWorkerSession({ worker: ANALYST }).then((found) => setSession(found.id), (error: unknown) => setProblem(errorText(error)));
  }, [client]);
  useEffect(find, [find]);
  // Called from the page, the box gets the cursor and keeps its words.
  useEffect(() => {
    if (called > 0) setFirst((now) => ({ text: "", n: now.n + 1 }));
  }, [called]);
  const send = async (text: string, files: readonly FileContent[]) => {
    const response = await createWorkforceClient(client).send(session!, about === undefined ? text : aboutCase(about, text), { stream: true, attachments: [...files] });
    onAbout(undefined);
    return response;
  };
  if (session === undefined) return problem === undefined ? <Loading label="Loading the conversation" /> : <Problem onRetry={find}>The conversation didn’t open. {problem}</Problem>;
  return (
    <Page.Provider value={{ cases, open: onOpen }}>
      <Chat
        worker={ANALYST}
        sessionId={session}
        onSend={send}
        cards={CARDS}
        readSent={readSent}
        toolWords={TOOLS}
        prefill={first}
        placeholder={about === undefined ? "What bothered you?" : "What do you want to know about it?"}
        about={
          about === undefined ? undefined : (
            <>
              <button type="button" className="tkm-clear" aria-label="Not about this finding" onClick={() => onAbout(undefined)}>
                ×
              </button>{" "}
              <About id={about} />
            </>
          )
        }
        empty={
          <div className="tkm-first">
            <strong>Tell it what bothered you</strong>
            <p>In your own words. It finds the conversation, reads back to where it went wrong, and recommends what to change.</p>
            {FIRST.map((text) => (
              <Button key={text} onClick={() => setFirst((now) => ({ text, n: now.n + 1 }))}>
                {text}
              </Button>
            ))}
          </div>
        }
      />
    </Page.Provider>
  );
}
