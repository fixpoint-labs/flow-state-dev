/** The button under a teammate's reply (`teammates.replyButtons`), there only while a questionnaire has questions without an answer. */
import type { ComponentType, ReactNode } from "react";
import { holdReply, useWaiting } from "./api";
import { LONGEST } from "./rules";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";

interface Props extends MainScreenLinks {
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

export default function UseAsAnswer({ text, ReplyButton, ...links }: Props) {
  const open = mainScreenOpener(links, "questionnaires");
  const { value } = useWaiting();
  if (open === undefined || value === undefined || !value.open.some((one) => one.gaps > 0) || text.trim() === "" || text.length > LONGEST.answer) return null;
  return (
    <ReplyButton
      onClick={() => {
        holdReply(text);
        open("reply");
      }}
    >
      Use as an answer
    </ReplyButton>
  );
}
