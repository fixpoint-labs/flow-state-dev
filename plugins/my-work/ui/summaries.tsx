/** One line about each text, and the sentence in it that asks something of you, from the small helper model and kept, so each is read once. */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@flow-state-dev/client";
import { useClient } from "@flow-state-dev/react";
import { errorText, useRun } from "@flow-state-dev/workstation/plugin-ui";
import { gist } from "./gist";
import { remember, remembered } from "./remember";
import { isRead, perClient, useSource, viewOf } from "./store";

const FLOW = "my-work";
/** As many as one call takes, and as much of each as it is shown. */
const AT_ONCE = 6;
/** As many as are held on to here. The view has them soon after. */
const NEWEST = 100;
const START = 5_000;
const END = 2_500;

/** The same text has the same key, whichever window asks. Two that share one is as good as impossible at this size. */
export function keyFor(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2_654_435_761);
    b = Math.imul(b ^ code, 1_597_334_677);
  }
  return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
const shown = (text: string) => (text.length <= START + END ? text : `${text.slice(0, START)}\n[the middle is left out]\n${text.slice(-END)}`);

interface Note {
  readonly key: string;
  readonly line: string;
  /** The sentence that asks something of you, or "". */
  readonly ask: string;
}
interface Summaries {
  readonly lines: ReadonlyMap<string, Note>;
  readonly want: (key: string, text: string) => void;
}
const Shared = createContext<Summaries | undefined>(undefined);

const written = (client: Client) => viewOf<{ lines: Note[] }>(client, FLOW, "summaries");
/** Whether the lines written so far are at hand. */
export const useWritten = () => isRead(useSource(written(useClient())));

/** Writes the lines that are missing for what is drawn inside it, a few at a time. */
export function WithSummaries({ children }: { children: ReactNode }) {
  const client = useClient();
  const { value, current } = useSource(written(client));
  const run = useRun(FLOW);
  // Also when the page is left or reloaded before the view has them, so no card changes its place on coming back.
  const held = perClient(client, "written", (): { notes: readonly Note[] } => ({ notes: JSON.parse(remembered(client, "written")?.text ?? "[]") as Note[] }));
  const [fresh, setFresh] = useState(held.notes);
  const [problem, setProblem] = useState<string>();
  const lines = useMemo(() => new Map([...(value?.lines ?? []), ...fresh].map((note) => [note.key, note])), [value, fresh]);
  const wanted = useRef(new Map<string, string>());
  const asked = useRef(new Set<string>());
  const [asks, setAsks] = useState(0);
  const [busy, setBusy] = useState(false);
  const want = useCallback((key: string, text: string) => {
    if (wanted.current.has(key)) return;
    wanted.current.set(key, text);
    setAsks((now) => now + 1);
  }, []);
  // One written while the page was left isn't asked for again.
  const known = value !== undefined && current;
  useEffect(() => {
    if (!known || busy || problem !== undefined) return;
    const next = [...wanted.current].filter(([key]) => !lines.has(key) && !asked.current.has(key)).slice(0, AT_ONCE);
    if (next.length === 0) return;
    // Each is asked for once: one the model leaves out keeps its first words.
    for (const [key] of next) asked.current.add(key);
    setBusy(true);
    run<{ lines: Note[] }>("summarize", { items: next.map(([key, text]) => ({ key, text: shown(text) })) })
      .then(
        (done) => {
          held.notes = [...held.notes, ...done.lines].slice(-NEWEST);
          remember(client, "written", () => JSON.stringify(held.notes));
          setFresh(held.notes);
        },
        (error) => {
          for (const [key] of next) asked.current.delete(key);
          setProblem(errorText(error));
        },
      )
      .finally(() => setBusy(false));
  }, [client, known, busy, problem, asks, lines, run, held]);
  const shared = useMemo(() => ({ lines, want }), [lines, want]);
  return (
    <Shared.Provider value={shared}>
      {children}
      {problem === undefined ? null : (
        <p className="of-quiet">
          The helper model couldn’t read these: {problem} Until it can, long items show their first words, and an answer that asks you something is not picked out: look for it under Recently completed.{" "}
          <button type="button" className="of-link" onClick={() => setProblem(undefined)}>
            Try again
          </button>
        </p>
      )}
    </Shared.Provider>
  );
}

/** The line about `text`, once there is one. Asks for it when it is drawn, unless `text` is undefined. */
export function useSummary(text: string | undefined): string | undefined {
  const shared = useContext(Shared);
  const key = useMemo(() => (text === undefined ? undefined : keyFor(text)), [text]);
  const want = shared?.want;
  useEffect(() => {
    if (key !== undefined) want?.(key, text!);
  }, [want, key, text]);
  return key === undefined ? undefined : shared?.lines.get(key)?.line;
}

/** For the sample: what a model would have said about `text`. No model is asked. */
export function WithNote({ text, ask, children }: { text: string; ask: string; children: ReactNode }) {
  const shared = useMemo((): Summaries => ({ lines: new Map([[keyFor(text), { key: keyFor(text), line: gist(text), ask }]]), want: () => {} }), [text, ask]);
  return <Shared.Provider value={shared}>{children}</Shared.Provider>;
}

/** The sentence in an answer that asks something of you, or "" when there is none or nobody read it yet. Has the model read all of `answers`. */
export function useAsks(answers: readonly string[]): (answer: string) => string {
  const shared = useContext(Shared);
  const want = shared?.want;
  useEffect(() => {
    if (want !== undefined) for (const answer of answers) want(keyFor(answer), answer);
  }, [want, answers]);
  const lines = shared?.lines;
  return useCallback((answer: string) => lines?.get(keyFor(answer))?.ask ?? "", [lines]);
}
