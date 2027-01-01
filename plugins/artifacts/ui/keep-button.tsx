/** The buttons under a reply (`workstation.replyButtons`): keep what is in it, or open what was kept. */
import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { errorText } from "@flow-state-dev/workstation/plugin-ui";
import { useAct, useList } from "./api";
import { useKinds } from "./kinds";
import { oneLine, worthKeeping } from "./rules";

export interface ReplyProps {
  readonly openPage: (key: string, item?: string) => void;
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

/** With `next`, the button that saves over the last one kept from this conversation. It has a fill of its own, as an icon belongs to a fill. */
export default function KeepButton({ workerId, sessionId, replyId, text, openPage, ReplyButton, next = false }: ReplyProps & { readonly next?: boolean }) {
  const { artifacts, refresh } = useList();
  const kinds = useKinds();
  const act = useAct();
  const found = useMemo(() => worthKeeping(text, kinds), [text, kinds]);
  const [state, setState] = useState<"saving" | { failed: string }>();
  const open = (item?: string) => openPage("artifacts", item);
  if (artifacts === undefined) return null;

  const kept = artifacts.filter((one) => one.replies.includes(replyId));
  const several = found.length > 1;
  const failed = typeof state !== "object" ? null : (
    <span role="alert" style={{ fontSize: 12, color: "var(--red)" }}>
      {kept.length === 0 ? "Not saved." : "Not all of it was saved."} {state.failed}
    </span>
  );
  // More than one stands in the list, newest first.
  if (kept.length > 0)
    return next ? null : (
      <>
        <ReplyButton disabled={state === "saving"} onClick={() => open(kept.length === 1 ? kept[0]!.id : undefined)}>
          Open in Artifacts
        </ReplyButton>
        {failed}
      </>
    );
  if (found.length === 0) return null;

  const save = async (artifact?: string) => {
    setState("saving");
    let id: string | undefined;
    try {
      for (const one of found) ({ id } = await act("save", { ...one, artifact, note: "", by: workerId, session: sessionId, reply: replyId }));
      setState(undefined);
      // The document was just read here. An app or a drawing was only code until now.
      if (several) open();
      else if (found[0]!.kind !== "document" || artifact !== undefined) open(id);
    } catch (error) {
      setState({ failed: errorText(error) });
    }
    refresh();
  };
  // The list is newest first, so this is the last one kept from this conversation.
  const before = several ? undefined : artifacts.find((one) => one.sessions.includes(sessionId) && one.kind === found[0]!.kind && !one.sample);
  if (next && before === undefined) return null;
  return (
    <>
      <ReplyButton disabled={state === "saving"} onClick={() => void save(next ? before?.id : undefined)}>
        {state === "saving" ? "Saving" : next ? `Save as version ${before!.n + 1} of “${oneLine(before!.title, 32)}”` : several ? `Save ${found.length} to Artifacts` : "Save to Artifacts"}
      </ReplyButton>
      {failed}
    </>
  );
}
