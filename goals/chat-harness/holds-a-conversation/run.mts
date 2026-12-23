/**
 * Goal check — the fsdev chat harness holds a conversation.
 *
 * Real model, real path, out of CI. See goal.md for the contract.
 *
 * Drives `fsdev chat hello-chat chat` over piped stdin against the real model
 * wired into examples/hello-chat, and asserts the assistant's answer to a
 * question ("What is my name?") — isolated from turn 1 via an intervening
 * /status block — recovered a name only turn 1 established. That the second
 * reply knows the name proves history threaded through the persistent session.
 * Built on the goal DSL (`goals/lib/goal.mts`).
 *
 * Run: pnpm tsx goals/chat-harness/holds-a-conversation/run.mts
 */
import { spawnSync } from "node:child_process";
import { HELLO_CHAT, intentFreeEnv, loadFixture } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixture = loadFixture<{ name: string; statement: string; question: string }>(
  import.meta.url,
  "conversation.json",
);

// statement → /status (Turns: 1) → question → /status (Turns: 2) → /exit.
// The /status between the turns is the delimiter that isolates the second reply.
const stdin = [fixture.statement, "/status", fixture.question, "/status", "/exit", ""].join("\n");

await goal("chat-harness › it holds a conversation", { model: "openai/gpt-5-mini", issue: "FIX-875" })
  .it("the reply to the question knows the name turn 1 gave", ({ check, evidence }) => {
    // The harness resolves the real model through examples/hello-chat's config.
    // Clear the ambient intent-ladder overrides so createModelResolver auto-wires
    // the available provider gateway instead of rejecting on an intent-less
    // override. (This previously deleted only FSDEV_INTENT_PLAN/_REASON by name,
    // so any other pinned intent still broke the run — intentFreeEnv strips the
    // whole prefix.)
    const result = spawnSync("pnpm", ["fsdev", "chat", "hello-chat", "chat"], {
      cwd: HELLO_CHAT,
      input: stdin,
      env: intentFreeEnv(),
      encoding: "utf8",
    });

    const transcript = result.stdout ?? "";
    process.stdout.write(transcript);
    if (result.stderr) process.stderr.write(result.stderr);

    check("exit", result.status === 0, `exited ${result.status} (expected 0)`);

    const firstStatus = transcript.indexOf("Turns:   1");
    const secondStatus = transcript.indexOf("Turns:   2");
    check("status", firstStatus !== -1 && secondStatus !== -1, "both /status blocks (Turns: 1 then Turns: 2) were not present");
    check("status", /Target:\s+hello-chat · chat/.test(transcript), "/status did not name the hello-chat · chat target");
    check("status", /Session:\s+sess_/.test(transcript), "/status did not name a session id");

    // Isolate the reply to the QUESTION: the segment between the end of the first
    // /status block (its Store: line) and the start of the second (its Target: line).
    let secondReply = "";
    if (firstStatus !== -1 && secondStatus !== -1) {
      const storeLineEnd = transcript.indexOf("\n", transcript.indexOf("Store:", firstStatus));
      const secondTargetStart = transcript.lastIndexOf("Target:", secondStatus);
      secondReply = transcript.slice(storeLineEnd + 1, secondTargetStart);
    }

    if (check("history", secondReply.trim().length > 0, "the reply to the question was empty")) {
      check(
        "history",
        secondReply.toLowerCase().includes(fixture.name.toLowerCase()),
        `the reply to the question did not contain "${fixture.name}" — history did not thread. ` +
          `Second reply: ${JSON.stringify(secondReply.slice(0, 200))}`,
      );
    }

    evidence(
      `the answer to "${fixture.question}" contained "${fixture.name}", recovered from turn-1 history ` +
        `(not the current prompt). Both /status blocks named the session and target.`,
    );
  })
  .run();
