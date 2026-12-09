import { useState } from "react";
import { Button, Card, defineScreens, Field, Input, Markdown, Notice, Textarea, useKitAction } from "@flow-state-dev/teammates/ui";

/** The Release notes page: paste a release's changes, get the notes, copy them. */
function DraftPage() {
  const [version, setVersion] = useState("1.0.0");
  const [changes, setChanges] = useState("");
  const [copied, setCopied] = useState(false);
  const draft = useKitAction<{ version: string; changes: string[] }, { notes: string }>("release-notes-drafts", "draft");
  const notes = draft.output?.notes;
  return (
    <div className="flex flex-col gap-4">
      <Card title="Draft release notes" description="One change per line.">
        <div className="flex flex-col gap-3">
          <Field label="Version">
            <Input value={version} onChange={(e) => setVersion(e.target.value)} className="max-w-40 font-mono" />
          </Field>
          <Field label="Changes" hint="A change that starts with Add or New goes under Added, one that starts with Fix under Fixed, and the rest under Changed.">
            <Textarea rows={8} value={changes} onChange={(e) => setChanges(e.target.value)} placeholder={"Adds dark mode\nFixes a crash on start"} />
          </Field>
          <div className="flex justify-end">
            <Button disabled={draft.running || changes.trim() === "" || version.trim() === ""} onClick={() => void draft.run({ version, changes: changes.split("\n") }).catch(() => {})}>
              {draft.running ? "Drafting…" : "Draft notes"}
            </Button>
          </div>
        </div>
      </Card>
      {draft.error === undefined ? null : <Notice tone="danger">{draft.error}</Notice>}
      {notes === undefined ? null : (
        <Card
          title="Notes"
          actions={
            <Button variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(notes).then(() => setCopied(true))}>
              {copied ? "Copied" : "Copy Markdown"}
            </Button>
          }
        >
          <Markdown text={notes} />
        </Card>
      )}
    </div>
  );
}

export default defineScreens({ pages: [{ id: "draft", label: "Release notes", component: DraftPage }] });
