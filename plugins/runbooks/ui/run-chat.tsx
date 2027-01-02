/** A run's own conversation with Runbook Clerk, beside its steps. Its tasks are filed there too. */
import { Chat } from "@flow-state-dev/workstation/plugin-ui";
import { sessionFor } from "./rules";
import { CLERK } from "./work";

const TOOLS = {
  readThisRun: ["reading the run", "read the run"],
  readRunbookRuns: ["looking through your runs", "looked through your runs"],
} as const;

export function RunChat({ run }: { run: string }) {
  return (
    <Chat
      worker={CLERK}
      sessionId={sessionFor(run)}
      toolWords={TOOLS}
      files={false}
      placeholder="Ask about this run…"
      empty="Ask what a step found, why it was sent back, or what the run waits for. Approving and sending back stay on the steps."
    />
  );
}
