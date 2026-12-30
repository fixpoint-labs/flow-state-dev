/** A button for something that can't be undone: the first press asks. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

export function Sure({ children, busy, onSure, className = "" }: { children: string; busy?: boolean; onSure: () => void; className?: string }) {
  const [asked, setAsked] = useState(false);
  if (!asked)
    return (
      <Button look="quiet" className={`it-start ${className}`} disabled={busy} onClick={() => setAsked(true)}>
        {children}
      </Button>
    );
  return (
    <div className={`it-actions ${className}`} role="group" aria-label={children}>
      <Button look="danger" disabled={busy} onClick={onSure}>
        {children} for good
      </Button>
      <Button autoFocus disabled={busy} onClick={() => setAsked(false)}>
        Keep it
      </Button>
    </div>
  );
}
