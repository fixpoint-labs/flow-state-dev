/** Hands the plan to Chief of Staff, who files tasks for what the team can do. The user reads the message first. */
import { useState } from "react";
import { useKept } from "./api";
import { handover, openGaps, type Plan } from "./rules";
import { errorText, type Links, messageTeammate, usePageClient } from "./shared/page";
import { Button, Problem } from "./shared/parts";

const CHIEF = "teammates.chief-of-staff";

/** Whether this plan was handed over: as it is now, as it was before a change, or never. Kept in this browser. */
export function useHandedOver(plan: Plan): { state: "now" | "earlier" | "never"; keep: () => void } {
  const [last, setLast] = useKept("dry-run.handed", "");
  const now = `${plan.id} ${plan.version}`;
  return { state: last === now ? "now" : last.startsWith(`${plan.id} `) ? "earlier" : "never", keep: () => setLast(now) };
}
export function HandedOver({ openTeammate }: Links) {
  return (
    <div className="dr-note" role="status">
      <span>Chief of Staff has this plan. {openTeammate === undefined ? "Open Chief of Staff in the sidebar to see the answer." : "The answer comes in that conversation."}</span>
      {openTeammate === undefined ? null : <Button onClick={() => openTeammate(CHIEF)}>Open it</Button>}
    </div>
  );
}

export function HandOver({ plan, again, onSent, onCancel }: { plan: Plan; again: boolean; onSent: () => void; onCancel: () => void }) {
  const client = usePageClient();
  const written = () => ({ text: handover(plan, again), version: plan.version });
  const [message, setMessage] = useState(written);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string>();
  const stale = message.version !== plan.version;
  const send = async () => {
    setSending(true);
    setProblem(undefined);
    try {
      await messageTeammate(client, CHIEF, message.text);
      onSent();
    } catch (error) {
      // It may have arrived and only the answer got lost.
      setProblem(`That wasn't confirmed. ${errorText(error)} Look in Chief of Staff's conversation before you send it again.`);
      setSending(false);
    }
  };
  const open = openGaps(plan).length;
  return (
    <div className="dr-hand">
      <label htmlFor="dr-message">Message to Chief of Staff</label>
      <textarea id="dr-message" autoFocus className="dr-field" rows={12} value={message.text} onChange={(event) => setMessage({ ...message, text: event.target.value })} />
      {stale ? (
        <div className="dr-note">
          <span>The plan has changed since this was written.</span>
          <Button onClick={() => setMessage(written())}>Write it again</Button>
        </div>
      ) : open === 0 ? null : (
        <p className="dr-hint">{open === 1 ? "One thing is" : `${open} things are`} still open. The message says so.</p>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="dr-acts">
        <Button look="primary" disabled={sending || stale || message.text.trim() === ""} onClick={() => void send()}>
          {sending ? "Sending" : "Send"}
        </Button>
        <Button look="quiet" disabled={sending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
