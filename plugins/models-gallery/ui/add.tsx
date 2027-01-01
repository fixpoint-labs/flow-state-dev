/** The button that adds a model, and what stands in its place when you have it or can't. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Enabled, Gallery, Shown } from "./api";
import { sameModel } from "./rules";
import { Tag, why } from "./words";

/** Add a model, or what stands in the way. */
export function Add({ model, gallery, onOpen, look }: { model: Shown; gallery: Gallery; onOpen?: (id: string) => void; look?: "primary" }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const has = gallery.mine.find((one) => sameModel(one.id, model.id));
  if (has !== undefined) return <State has={has} />;
  const blocked = why(model);
  if (blocked !== null) return onOpen === undefined ? null : <Button look="quiet" className="mg-needs" title={blocked.long} onClick={() => onOpen(model.id)}>{blocked.short}</Button>;
  if (gallery.locked !== null) return null;
  const add = async () => {
    setBusy(true);
    setFailed(await gallery.turnOn(model.served.id!, model.served.first));
    setBusy(false);
  };
  return (
    <span className="mg-add">
      <Button look={look} disabled={busy} aria-label={`Add ${model.name}`} onClick={() => void add()}>{busy ? "Adding" : "Add"}</Button>
      {failed === undefined ? null : <span role="alert" className="mg-wrong">{failed}</span>}
    </span>
  );
}

export function State({ has }: { has: Enabled }) {
  if (has.state === "waiting") return <Tag tone="wait">On after a restart</Tag>;
  if (has.state === "blocked") return <Tag tone="wait">No key</Tag>;
  return <Tag tone="on">{has.team ? "Team's model" : "Added"}</Tag>;
}
