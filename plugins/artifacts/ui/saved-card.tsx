/** The card Maker leaves in a conversation when it saves something (`data:artifacts:saved`). */
import { useState } from "react";
import { Button, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useOne } from "./api";
import { Sign } from "./bits";
import { useKinds } from "./kinds";
import { Viewer } from "./viewer";
import "./artifacts.css";

export default function SavedCard({ item }: { item: { value: { id: string; version: number } } }) {
  const { id, version } = item.value;
  const { artifact } = useOne(id);
  const kinds = useKinds();
  const [open, setOpen] = useState(false);
  const saved = artifact?.versions.find((one) => one.n === version);
  return (
    <Screen accent="teal" role="region" className="af-root af-card" aria-label="Saved to Artifacts">
      <Sign kind={artifact?.kind ?? "document"} />
      <span className="af-title">
        <span>{artifact === undefined ? "Saved to Artifacts" : artifact === null ? "Deleted from Artifacts" : artifact.title}</span>
        {artifact ? (
          <span className="af-quiet">
            {kinds.find((kind) => kind.id === artifact.kind)?.title ?? "Unknown kind"}, version {version}
            {saved === undefined || saved.note === "" ? "" : `. ${saved.note}`}
          </span>
        ) : null}
      </span>
      {artifact ? <Button onClick={() => setOpen(true)}>Open</Button> : null}
      {open ? <Viewer id={id} version={version} onClose={() => setOpen(false)} /> : null}
    </Screen>
  );
}
