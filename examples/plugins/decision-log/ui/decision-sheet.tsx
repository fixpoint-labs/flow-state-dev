/**
 * One decision's sheet (`workstation.slots.sheets` → `decision-log/decision`), opened beside the
 * right panel by a decision in the Decisions tab, as a task's card opens its task. Workstation hands
 * it the decision's ID as `item`.
 */
import { useState } from "react";
import "./decision-log.css";
import { DecisionCard } from "./decision-card";
import { errorMessage, formatDecisionMarkdown, useDecisionLogActions, useDecisionLogView, type DecisionStatus } from "./api";

export default function DecisionSheet({ item }: { item?: string }) {
  const { value, refresh } = useDecisionLogView();
  const { update, remove, busy } = useDecisionLogActions(refresh);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const decision = value?.decisions.find((entry) => entry.id === item);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (value === undefined) return null;
  if (decision === undefined) {
    return (
      <div className="dl-sheet">
        <div className="dl-empty-sheet">
          <strong>{item === undefined ? "No decision named" : `No decision ${item}`}</strong>
          <p>It may have been deleted. The Decisions tab lists the ones there are.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="dl-sheet">
      {error ? <p className="dl-error" role="alert">{error}</p> : null}
      <DecisionCard
        item={decision}
        busy={busy}
        copied={copied}
        onStatus={(next: DecisionStatus) => void run(() => update({ id: decision.id, status: next }))}
        onCopy={() =>
          void navigator.clipboard.writeText(formatDecisionMarkdown(decision)).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1_500);
            },
            () => setError("Clipboard access was unavailable in this browser context."),
          )
        }
        onDelete={() => void run(() => remove(decision.id))}
      />
    </div>
  );
}
