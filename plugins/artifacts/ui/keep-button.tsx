/** The buttons under a reply (`teammates.replyButtons`): keep what is in it, or open what was kept. */
import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { useAct, useList } from "./api";
import { useKinds } from "./kinds";
import { oneLine, worthKeeping } from "./rules";
import { mainScreenOpener, type MainScreenLinks } from "./shared/main-screen";
import { errorText } from "./shared/page";

interface ReplyProps extends MainScreenLinks {
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

export default function KeepButton({ workerId, sessionId, replyId, text, openPage, openSheet, ReplyButton }: ReplyProps) {
  const { artifacts, refresh } = useList();
  const kinds = useKinds();
  const act = useAct();
  const found = useMemo(() => worthKeeping(text, kinds), [text, kinds]);
  const [state, setState] = useState<"saving" | { failed: string }>();
  const open = mainScreenOpener({ openPage, openSheet }, "artifacts");
  if (artifacts === undefined) return null;

  const kept = artifacts.find((one) => one.replies.includes(replyId));
  if (kept !== undefined) return <ReplyButton onClick={() => open?.(kept.id)}>Open in Artifacts</ReplyButton>;
  if (found === undefined) return null;

  const save = async (artifact?: string) => {
    setState("saving");
    try {
      const { id } = await act("save", { ...found, artifact, note: "", by: workerId, session: sessionId, reply: replyId });
      refresh();
      setState(undefined);
      // The document was just read here. An app or a drawing was only code until now.
      if (found.kind !== "document" || artifact !== undefined) open?.(id);
    } catch (error) {
      setState({ failed: errorText(error) });
    }
  };
  // The list is newest first, so this is the last one kept from this conversation.
  const before = artifacts.find((one) => one.sessions.includes(sessionId) && one.kind === found.kind && !one.sample);
  const failed = typeof state === "object" ? state.failed : undefined;
  return (
    <>
      <ReplyButton disabled={state === "saving"} onClick={() => void save()}>
        {state === "saving" ? "Saving" : "Save to Artifacts"}
      </ReplyButton>
      {before === undefined ? null : (
        <ReplyButton disabled={state === "saving"} onClick={() => void save(before.id)}>
          Save as version {before.n + 1} of “{oneLine(before.title, 32)}”
        </ReplyButton>
      )}
      {failed === undefined ? null : (
        <span role="alert" style={{ fontSize: 12, color: "var(--red)" }}>
          Not saved. {failed}
        </span>
      )}
    </>
  );
}
