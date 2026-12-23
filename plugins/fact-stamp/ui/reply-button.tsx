/** The button under a teammate's reply (`teammates.replyButtons`): sends that reply, then says how it came out. */
import { type ComponentType, type ReactNode, useState } from "react";
import { CHECKER, useBusy, useDesk, useSend } from "./api";
import { inShort, LONGEST, tally } from "./rules";

interface Props {
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly openSheet: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
/** A reply shorter than this holds nothing to look up: "Done." */
const SHORT = 60;

export default function CheckReply(props: Props) {
  return props.workerId === CHECKER || props.text.trim().length < SHORT ? null : <Check {...props} />;
}

function Check({ workerId, sessionId, replyId, text, openSheet, ReplyButton }: Props) {
  const { desk, add } = useDesk();
  const send = useSend(add);
  const busy = useBusy();
  const [state, setState] = useState<"sending" | "failed">();
  const draft = desk?.drafts.find((one) => one.reply === replyId);
  if (desk === undefined) return null;
  if (draft !== undefined) {
    const going = busy.has(draft.conversation) && (!draft.read || tally(draft).left > 0);
    return <ReplyButton onClick={() => openSheet("fact-stamp/desk", draft.id)}>{going ? "Checking the facts" : inShort(draft) || "Open fact check"}</ReplyButton>;
  }
  if (text.length > LONGEST.text)
    return (
      <ReplyButton disabled onClick={() => undefined}>
        Too long to fact-check
      </ReplyButton>
    );
  const start = async () => {
    setState("sending");
    try {
      openSheet("fact-stamp/desk", await send(text, null, { workerId, sessionId, replyId }));
      setState(undefined);
    } catch (error) {
      console.warn("fact-stamp:", error);
      setState("failed");
    }
  };
  return (
    <ReplyButton disabled={state === "sending"} onClick={() => void start()}>
      {state === "sending" ? "Sending" : state === "failed" ? "Couldn’t send. Try again" : "Check the facts"}
    </ReplyButton>
  );
}
