/** The button under a teammate's reply (`workstation.replyButtons`): keep the reply, or open what became of it. */
import { useState } from "react";
import { errorText, useRun, useTeam, type WorkstationReplyButtonProps } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, useKept } from "./api";

/** A shorter reply holds nothing to keep: "Done." */
const SHORT = 40;

export default function KeepReply({ workerId, replyId, text, openPage, ReplyButton }: WorkstationReplyButtonProps) {
  const { value, refresh } = useKept();
  const run = useRun(PAGE);
  const team = useTeam();
  const [state, setState] = useState<"keeping" | { failed: string }>();
  const id = `p-${replyId}`.replace(/[^\w-]/g, "-").slice(0, 120);
  const notes = value?.replies[id];
  if (value === undefined || (notes === undefined && text.trim().length < SHORT)) return null;
  if (notes !== undefined) return <ReplyButton onClick={() => openPage(PAGE, notes[0] ?? "inbox")}>In Knowledge Hub</ReplyButton>;
  const keep = async () => {
    setState("keeping");
    try {
      const { refused } = await run<{ refused?: string }>("keep", { id, text, by: "reply", kind: "memory", name: team?.find((one) => one.id === workerId)?.name ?? "a teammate" });
      if (refused !== undefined) throw new Error(refused);
      setState(undefined);
    } catch (error) {
      setState({ failed: errorText(error) });
    }
    refresh();
  };
  return (
    <>
      <ReplyButton disabled={state === "keeping"} onClick={() => void keep()}>
        Keep in Knowledge Hub
      </ReplyButton>
      {typeof state !== "object" ? null : (
        <span role="alert" style={{ fontSize: 12, color: "var(--red)" }}>
          Not kept. {state.failed}
        </span>
      )}
    </>
  );
}
