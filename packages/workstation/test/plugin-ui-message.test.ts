/**
 * A plugin's message to a teammate (`messageTeammate`), over the real host: it must land in the
 * conversation Workstation itself opens for that teammate, or the user never sees it there.
 */
import { describe, expect, it } from "vitest";
import { messageTeammate } from "../plugin-ui/data";
import { openHost, scratch } from "./scripted-host";

const CHIEF = "teammates.chief-of-staff";
const OFF = { on: false, repository: null, reason: "no repository", remedy: "none needed" } as const;

describe("messageTeammate", () => {
  it("writes in the conversation Workstation opens for the teammate, or in the one named", async () => {
    const { client, workforce, systems } = await openHost(scratch(false), OFF);
    const shown = await workforce.ensureWorkerSession({ worker: CHIEF });
    const sent = await messageTeammate(client, CHIEF, "Read my notes.");
    expect(sent).toMatchObject({ sessionId: shown.id, flow: shown.flowKind });
    expect((await client.flow(sent.flow).request(sent.requestId).result()).status).toBe("completed");
    expect(systems).toHaveLength(1);

    const second = await workforce.startSession(CHIEF);
    expect((await messageTeammate(client, CHIEF, "And these.", { sessionId: second.id })).sessionId).toBe(second.id);

    // A plugin's own conversation, at an id the plugin chose: its first message makes it.
    const own = await messageTeammate(client, CHIEF, "Hello.", { sessionId: "my-plugin-1" });
    expect((await client.flow(own.flow).request(own.requestId).result()).status).toBe("completed");
  });

  it("takes a second one on a new install, while the first is still storing the user", async () => {
    const { client } = await openHost(scratch(false), OFF);
    const first = await messageTeammate(client, CHIEF, "One.");
    expect((await messageTeammate(client, CHIEF, "Two.")).sessionId).toBe(first.sessionId);
  });

  it("says the teammate is gone, in words a screen can show", async () => {
    const { client } = await openHost(scratch(false), OFF);
    await expect(messageTeammate(client, "teammates.fired", "Hello?")).rejects.toThrow("That teammate isn't on your team any more.");
  });
});
