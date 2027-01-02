/** Say what wasn't right: a kind, a few words, and the look starts. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { AREA_KEYS, type Area } from "./rules";

const SAYS: Record<Area | "other", string> = {
  unneeded: "It wasn’t needed",
  closing: "It should be closed",
  late: "It came up too late",
  repeats: "It repeats itself",
  refused: "It failed or refused",
  other: "Something else",
};
export function ReportForm({ busy, area: from = "other", onSend, onCancel }: { busy: boolean; area?: Area | "other"; onSend: (area: Area | "other", note: string) => void; onCancel?: () => void }) {
  const [area, setArea] = useState<Area | "other">(from);
  const [note, setNote] = useState("");
  return (
    <form
      className="tkm-stack"
      onSubmit={(event) => {
        event.preventDefault();
        onSend(area, note.trim());
      }}
    >
      <fieldset className="tkm-kinds">
        <legend>What wasn’t right?</legend>
        {[...AREA_KEYS, "other" as const].map((one) => (
          <label key={one}>
            <input type="radio" name="kind" checked={area === one} onChange={() => setArea(one)} />
            <span>{SAYS[one]}</span>
          </label>
        ))}
      </fieldset>
      <textarea className="wsp-field" aria-label="In your words" placeholder={area === "other" ? "In your words" : "In your words (optional)"} rows={3} maxLength={1_000} value={note} onChange={(event) => setNote(event.target.value)} />
      <div className="tkm-actions">
        <Button type="submit" look="primary" disabled={busy || (area === "other" && note.trim() === "")}>
          Find out what went wrong
        </Button>
        {onCancel === undefined ? null : (
          <Button look="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
