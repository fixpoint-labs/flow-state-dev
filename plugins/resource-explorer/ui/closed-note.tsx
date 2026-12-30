/** Why the page or the list has nothing to show yet. */
import { Button, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import type { Closed } from "./api";
import { PluginIcon } from "./icon";

/** Why there is nothing to show yet, and how to change that. `short` for the list. */
export function ClosedNote({ closed, short, onRetry }: { closed: Closed; short?: boolean; onRetry?: () => void }) {
  const title = closed === "off" ? "The DevTool is off" : "Workstation needs an update";
  const words = closed === "off" ? "Resource Explorer reads through the DevTool. In Settings, under Developer, turn on Show the DevTool, then restart. It works only on this computer, without a sign-in." : "This version of Workstation can’t list what it stores yet. Update it, then come back.";
  if (short) return <p className="rx-quiet">{title}.</p>;
  return (
    <Welcome icon={<PluginIcon size={64} />} title={title} actions={onRetry === undefined ? null : <Button look="primary" onClick={onRetry}>Look again</Button>}>
      {words}
    </Welcome>
  );
}
