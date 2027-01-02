/** The one conversation with Spec Checker, beside the spec. What the page's buttons ask it is said there too. */
import { Chat } from "@flow-state-dev/workstation/plugin-ui";
import { CHECKER, type Work } from "./work";

const LOOKING = ["looking through your project", "looked through your project"] as const;
const RECORDING = ["recording what it found", "recorded what it found"] as const;
const TOOLS = {
  readLivingSpec: ["reading the spec", "read the spec"],
  startLivingSpec: ["writing the first draft", "wrote the first draft"],
  proveSpecLine: RECORDING,
  disproveSpecLine: RECORDING,
  leaveSpecLineOpen: RECORDING,
  listSpecFiles: LOOKING,
  searchSpecFiles: LOOKING,
  readSpecFile: LOOKING,
} as const;

export function CheckerChat({ work }: { work: Work }) {
  return (
    <Chat
      worker={CHECKER}
      sessionId={work.session}
      draftId="living-spec"
      onSend={work.say}
      toolWords={TOOLS}
      placeholder="Ask about a line, or say what to check"
      empty={
        <div className="ls-empty">
          <strong>Talk about the spec with Spec Checker</strong>
          <p>Ask why a line is broken, or what would prove it. It reads your project and records what it finds.</p>
        </div>
      }
    />
  );
}
