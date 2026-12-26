/** The button under a teammate's reply (`teammates.replyButtons`): add the feedback in it to the log. */
import { type ComponentType, type ReactNode, useState } from "react";
import { itemOf, many, useAdd, useNameOf, useShown } from "./api";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";
import { errorText } from "./shared/page";

interface Props extends MainScreenLinks {
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
/** A shorter reply holds no feedback: "Done." */
const SHORT = 80;

export default function AddReply({ workerId, replyId, text, ReplyButton, ...links }: Props) {
  const { value, refresh } = useShown();
  const add = useAdd();
  const nameOf = useNameOf();
  const [state, setState] = useState<"adding" | "failed">();
  const id = `reply-${replyId}`.slice(0, 80);
  const its = value?.sources.find((one) => one.id === id);
  const open = mainScreenOpener(links, "feedback-log");
  if (open === undefined || value === undefined || (its === undefined && text.trim().length < SHORT)) return null;
  if (its !== undefined)
    return <ReplyButton onClick={() => open(itemOf({ source: id }))}>{its.state !== "done" ? "Reading the feedback" : its.waiting > 0 ? `${its.waiting} to review` : its.found === 0 ? "No requests in it" : `${many(its.found, "request")} in Feedback Log`}</ReplyButton>;
  const start = async () => {
    setState("adding");
    try {
      const name = await nameOf(workerId).catch(() => "a teammate");
      // No date: the reply is from today, what it reports may not be.
      await add({ id, kind: "reply", title: `Reply from ${name}` }, [{ text, customer: "", person: "", email: "", date: null }]);
      setState(undefined);
      refresh();
      open(itemOf({ source: id }));
    } catch (error) {
      console.warn(`feedback-log: ${errorText(error)}`);
      setState("failed");
    }
  };
  return (
    <ReplyButton disabled={state === "adding"} onClick={() => void start()}>
      {state === "adding" ? "Adding" : state === "failed" ? "Couldn’t add it. Try again" : "Add to Feedback Log"}
    </ReplyButton>
  );
}
