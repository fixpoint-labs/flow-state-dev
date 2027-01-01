// @vitest-environment happy-dom
// FIX-3579.
/**
 * What a message waiting to be read says it waits on. A message queued behind
 * a question you never answered used to say its teammate "reads it next", or
 * "after this turn", and stayed there through every later answer: nothing said
 * that a question far up the chat held it, and nothing there could end it.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import type { WorkerMessageResourceState } from "@flow-state-dev/workforce/browser";
import { App } from "../src/components/App";
import { runningTurn } from "../src/lib/talk";
import { linesOf, message } from "./lines";
import { scriptedServer, ScriptedProvider } from "./scripted-server";

const LEAD = "teammates.chief-of-staff";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

const conversation = () => screen.getByRole("main", { name: "Conversation" });
const pending = () => conversation().querySelector<HTMLElement>("[data-pending=msg_held]");
const said = () => pending()?.querySelector("[data-pending-line]")?.textContent;

/** The app with one message of Lead's own, from another of its conversations, queued behind the user in its main one. */
function renderHeld() {
  const server = scriptedServer({ speed: 0.05 });
  const held: WorkerMessageResourceState = {
    id: "msg_held", exchange: "msg_held", from: LEAD, to: LEAD, text: "An app bug needs a fix task.", hop: 1, status: "unconfirmed", queuedBehind: "user",
    fromSession: "wks_pair", fromFlow: "agent", toSession: server.conversationOf(LEAD), toFlow: "agent", at: Date.now(),
  };
  const stopped: string[] = [];
  const client = {
    ...server.client,
    view: async (ref: { view: string }, input: { worker?: string }, options?: unknown) => {
      const read = await server.client.view(ref as never, input as never, options as never);
      return ref.view === "workerMessages" && input.worker === LEAD ? { ...read, value: [held, ...(read.value as unknown[])] } : read;
    },
    flow: (...at: Parameters<Client["flow"]>) => ({
      ...server.client.flow(...at),
      request: (id: string) => ({ abort: async () => void stopped.push(id) }),
    }),
  } as unknown as Client;
  render(<ScriptedProvider server={server} client={client}><App /></ScriptedProvider>);
  return { server, stopped };
}

/** Have Lead ask its question, and leave it unanswered. */
async function leaveQuestionOpen() {
  const box = await screen.findByLabelText("Message Lead");
  await act(async () => {
    fireEvent.change(box, { target: { value: "Please hire a new contributor." } });
    fireEvent.keyDown(box, { key: "Enter" });
  });
  await within(conversation()).findByRole("region", { name: "Lead asks" });
}

describe("a message held behind a question you haven't answered", () => {
  it("names the question, who sent the message and its words, and never says it is read next or after a turn", async () => {
    renderHeld();
    await leaveQuestionOpen();
    await waitFor(() => expect(said()).toBe("← Lead sent a message from another conversation · waits for your answer to “Contributor role”"));
    expect(pending()!.textContent).toContain("An app bug needs a fix task.");
  });

  it("takes the answer on the card, and the question's turn goes on", async () => {
    renderHeld();
    await leaveQuestionOpen();
    fireEvent.click(await within(pending()!).findByRole("button", { name: "Answer" }));
    fireEvent.change(within(pending()!).getByPlaceholderText("Type your answer…"), { target: { value: "The docs site" } });
    await act(async () => fireEvent.click(within(pending()!).getByRole("button", { name: "Submit" })));
    expect(await within(conversation()).findByText("Hiring a contributor for: The docs site.", {}, { timeout: 2000 })).toBeTruthy();
    // No question is open any more, so the card offers nothing to answer.
    await waitFor(() => expect(within(pending()!).queryByRole("button", { name: "Answer" })).toBeNull());
  });

  it("stops the turn that asked, not the one running", async () => {
    const { server, stopped } = renderHeld();
    await leaveQuestionOpen();
    const inbox = await server.client.view({ view: "inbox" } as never, {} as never);
    const asked = (inbox.value as unknown as { items: { holds: { source: { requestId: string } }[] }[] }).items[0]!.holds[0]!.source.requestId;
    await act(async () => fireEvent.click(await within(pending()!).findByRole("button", { name: "Stop that turn" })));
    expect(stopped).toEqual([asked]);
  });

  it("says it waits for an earlier turn, and offers nothing to answer, when no question is open there", async () => {
    renderHeld();
    await screen.findByLabelText("Message Lead");
    await waitFor(() => expect(said()).toBe("← Lead sent a message from another conversation · waits for an earlier turn to end"));
    expect(within(pending()!).queryAllByRole("button")).toEqual([]);
  });
});

describe("the turn a message is read after", () => {
  const name = () => "Researcher";
  const received = { id: "r_1", type: "data", dataType: "workforce:received", status: "completed", requestId: "req_2", itemIndex: 0, ts: 2, provenance: { blockName: "w", blockInstanceId: "w", phase: "main" }, agentName: "r", value: { id: "msg_1", from: "teammates.researcher", text: "Nov 12" } };

  it("is named by whom it answers: you, or the teammate whose message it reads", () => {
    const yours = message("u_1", "req_1", "user", "Plan the launch.");
    expect(runningTurn(linesOf([yours]), name)).toBe("its reply to you");
    expect(runningTurn(linesOf([yours, received]), name)).toBe("its reply to Researcher");
  });

  it("isn't named after an older turn's line when its own don't say what it answers", () => {
    const lines = linesOf([message("u_1", "req_1", "user", "Plan the launch."), message("a_3", "req_3", "assistant", "The task ended.")]);
    expect(runningTurn(lines, name)).toBe("this turn");
  });
});
