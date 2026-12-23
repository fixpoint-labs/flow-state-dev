/** What the screens read and do. */
import { useCallback, useMemo } from "react";
import { viewRef } from "@flow-state-dev/client";
import { newId, useLive, usePageClient, useRun } from "./shared/page";
import type { Home, One, Waiting } from "./shapes";

const FLOW = "questionnaires";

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

/** What a questionnaire came in, read once when it is needed. */
export function useOriginal() {
  const client = usePageClient();
  return useCallback(async (id: string) => (await client.view(viewRef(FLOW, "original"), { id } as never)).value as { tabs: string[][][]; file: string | null }, [client]);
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
