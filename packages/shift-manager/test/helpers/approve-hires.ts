/**
 * A hire waits for the user's yes. For a test whose story is what happens
 * after a hire, this answers each hire a request is held on as the user does
 * in Inbox (Approve, through the resume route), and waits for the request to end.
 */
import type { SuspensionRecord } from "@flow-state-dev/core/types";
import type { Lab } from "../../teams/devteam/host.mts";

/** Approve every hire `requestId` waits on until it ends; a request held on anything else is left held. */
export async function approveHires(lab: Lab, requestId: string | undefined): Promise<void> {
  if (requestId === undefined) return;
  const runtime = await lab.state.getRuntime();
  const answered = new Set<string>();
  for (let i = 0; i < 400; i += 1) {
    const status = String((await runtime.stores.request.get(requestId))?.status);
    if (status !== "suspended" && status !== "in_progress") return;
    if (status === "suspended") {
      const pending = (await runtime.stores.suspensions.list({ status: "pending" })) as SuspensionRecord[];
      const held = pending.filter((s) => s.requestId === requestId);
      if (held.length === 0 && answered.size === 0) return;
      if (held.some((s) => s.reason !== "user_approval" || !s.message.startsWith("Hire worker"))) return;
      const hire = held.find((s) => !answered.has(s.suspensionId));
      if (hire !== undefined) {
        answered.add(hire.suspensionId);
        const sent = await lab.door("POST", `${hire.flowId ?? hire.flowKind}/requests/${requestId}/resume`, {
          body: { suspensionId: hire.suspensionId, action: "approve" },
        });
        if (sent.status !== 202) throw new Error(`the hire's approval was refused: ${JSON.stringify(sent.body)}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("the request holding a hire never finished");
}
