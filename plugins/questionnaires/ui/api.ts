/** What the screens read and do. */
import { useCallback, useMemo } from "react";
import { viewRef } from "@flow-state-dev/client";
import type { Choice, Known, Library, Questionnaire, Tally } from "./rules";
import { newId, useLive, usePageClient, useRun } from "./shared/page";

const FLOW = "questionnaires";

export interface Line extends Tally {
  readonly id: string;
  readonly name: string;
  readonly customer: string;
  readonly due: string | null;
  readonly at: number;
  readonly sentAt: number | null;
  readonly running: boolean;
}
export interface Moved {
  readonly questionnaire: string;
  readonly name: string;
  readonly customer: string;
  readonly item: string;
  readonly question: string;
  readonly was: { readonly choice: Choice; readonly answer: string };
  readonly now: { readonly choice: Choice; readonly answer: string } | null;
  readonly version: number;
}
export interface Home {
  readonly today: string;
  /** The model that reads the documents, by name. */
  readonly model: string;
  readonly library: Library;
  readonly questionnaires: readonly Line[];
  readonly moved: readonly Moved[];
  /** Where each library answer was used. */
  readonly uses: Readonly<Record<string, readonly { readonly id: string; readonly name: string; readonly customer: string; readonly sent: boolean }[]>>;
}
export interface One {
  readonly today: string;
  readonly sample: boolean;
  readonly owner: string;
  readonly months: number;
  readonly hasDocuments: boolean;
  readonly questionnaire: Questionnaire | null;
  readonly running: boolean;
  readonly known: readonly Known[];
}
export interface Waiting {
  readonly open: readonly { readonly id: string; readonly name: string; readonly customer: string; readonly left: number; readonly gaps: number; readonly running: boolean }[];
  readonly moved: number;
  readonly review: number;
  readonly empty: boolean;
}

export const useHome = () => useLive<Home>(FLOW, "home");
export const useOne = (id: string) => {
  // One object per id: a new one each time would read as a new question to the server.
  const input = useMemo(() => ({ id }), [id]);
  return useLive<One>(FLOW, "one", input);
};
export const useWaiting = () => useLive<Waiting>(FLOW, "waiting");

/** Something the server turned down, in its own words. */
export class TurnedDown extends Error {}
/** Run an action; a refusal is thrown, so a caller can't miss it. */
export function useAct() {
  const run = useRun(FLOW);
  return useCallback(
    async <T extends object = object>(action: string, input: Record<string, unknown> = {}): Promise<T> => {
      const answer = await run<T & { refused?: string }>(action, input);
      if (answer.refused !== undefined) throw new TurnedDown(answer.refused);
      return answer;
    },
    [run],
  );
}
export type Act = ReturnType<typeof useAct>;

/** The rows a questionnaire came in, read once when they are needed. */
export function useOriginal() {
  const client = usePageClient();
  return useCallback(async (id: string) => (await client.view(viewRef(FLOW, "original"), { id } as never)).value as { tabs: string[][][] }, [client]);
}
/** Send a PDF, whose text the server reads. */
export function useSendPdf() {
  const client = usePageClient();
  return useCallback(
    async (id: string, file: File) => {
      const flow = client.flow(FLOW);
      const attachment = await flow.upload({ data: file, mediaType: "application/pdf", filename: file.name });
      const sent = await flow.send("putPdf", { id, name: file.name }, { sessionId: newId(FLOW), attachments: [attachment] });
      const done = await sent.result({ pollMs: 100 });
      if (done.status !== "completed") throw new Error(done.error?.message ?? "That didn't work. Try again.");
      const refused = (done.output as { refused?: string }).refused;
      if (refused !== undefined) throw new TurnedDown(refused);
    },
    [client],
  );
}

/** A reply's words, held for the sheet its button opens. */
const REPLY = "questionnaires:reply";
export const holdReply = (text: string): void => sessionStorage.setItem(REPLY, text);
export const heldReply = (): string => sessionStorage.getItem(REPLY) ?? "";
