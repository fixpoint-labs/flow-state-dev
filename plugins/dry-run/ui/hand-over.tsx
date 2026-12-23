/** Hands the plan to Chief of Staff, who files tasks for what the team can do. The user reads the message first. */
import { useCallback, useState } from "react";
import { errorText, type Links, messageTeammate, usePageClient } from "./shared/page";
import { Button, Problem } from "./shared/parts";
import { handover, openGaps, type Plan } from "./rules";

const CHIEF = "teammates.chief-of-staff";

export function HandOver({ plan, primary, openTeammate }: { plan: Plan; primary: boolean } & Links) {
  const client = usePageClient();
  const [message, setMessage] = useState<string>();
  const [sending, setSending] = useState(false);
  /** The plan as it was sent. A changed one can be handed over again. */
  const [sent, setSent] = useState<number>();
  const [problem, setProblem] = useState<string>();
  const send = async () => {
    setSending(true);
    setProblem(undefined);
    try {
      await messageTeammate(client, CHIEF, message!);
      setSent(plan.version);
      setMessage(undefined);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSending(false);
    }
  };
  // It opens under the steps, often below the edge of the sheet.
  const intoView = useCallback((node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" }), []);
  if (message === undefined && sent === plan.version)
    return (
      <div ref={intoView} className="dr-note" role="status">
        <span>Chief of Staff has the plan. The answer comes in that conversation.</span>
        {openTeammate === undefined ? null : <Button onClick={() => openTeammate(CHIEF)}>Open it</Button>}
      </div>
    );
  if (message === undefined)
    return (
      <Button look={primary ? "primary" : undefined} onClick={() => setMessage(handover(plan))}>
        Hand to Chief of Staff
      </Button>
    );
  const open = openGaps(plan).length;
  return (
    <div ref={intoView} className="dr-hand">
      <label htmlFor="dr-message">Message to Chief of Staff</label>
      <textarea id="dr-message" autoFocus className="dr-field" rows={10} value={message} onChange={(event) => setMessage(event.target.value)} />
      {open === 0 ? null : <p className="dr-hint">{open === 1 ? "One thing is" : `${open} things are`} still open. The message says so.</p>}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="dr-acts">
        <Button look="primary" disabled={sending || message.trim() === ""} onClick={() => void send()}>
          {sending ? "Sending" : "Send"}
        </Button>
        <Button look="quiet" disabled={sending} onClick={() => setMessage(undefined)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
