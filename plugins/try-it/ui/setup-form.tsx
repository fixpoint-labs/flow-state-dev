/** How the project starts, as the user says it. */
import { useId, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Setup } from "./rules";

export function SetupForm({ setup, pressed, onSave, onCancel }: { setup: Setup; pressed: boolean; onSave: (next: Setup) => void; onCancel: () => void }) {
  const id = useId();
  // Taken once: a later read must not write over what is being typed.
  const [install, setInstall] = useState(setup.install);
  const [start, setStart] = useState(setup.start);
  const [files, setFiles] = useState(setup.files.join("\n"));
  return (
    <form
      className="ti-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ install, start, files: files.split("\n").map((file) => file.trim()).filter((file) => file !== "") });
      }}
    >
      <label htmlFor={`${id}-start`}>Command that starts the app</label>
      <input id={`${id}-start`} className="wsp-field" autoFocus value={start} onChange={(event) => setStart(event.target.value)} placeholder="pnpm run dev" spellCheck={false} autoComplete="off" required aria-describedby={`${id}-port`} />
      <p id={`${id}-port`} className="ti-quiet">
        It is given a free port as <code>PORT</code>. If your app takes it another way, write <code>{"{port}"}</code> in the command.
      </p>
      <label htmlFor={`${id}-install`}>Command that installs what it needs</label>
      <input id={`${id}-install`} className="wsp-field" value={install} onChange={(event) => setInstall(event.target.value)} placeholder="Nothing to install" spellCheck={false} autoComplete="off" />
      <label htmlFor={`${id}-files`}>Files to copy from your folder</label>
      <textarea id={`${id}-files`} className="wsp-field" rows={2} value={files} onChange={(event) => setFiles(event.target.value)} placeholder=".env.local" spellCheck={false} aria-describedby={`${id}-files-help`} />
      <p id={`${id}-files-help`} className="ti-quiet">
        One to a line. Only what the app needs and git doesn’t hold, such as its settings. The branch’s code can read them.
      </p>
      <div className="ti-row">
        <Button type="submit" look="primary" disabled={pressed || start.trim() === ""}>
          {pressed ? "Starting…" : "Save and run the app"}
        </Button>
        <Button look="quiet" disabled={pressed} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
