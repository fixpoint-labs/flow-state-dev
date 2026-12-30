/** The button under a teammate's reply (`workstation.replyButtons`), there only while a questionnaire has questions without an answer. */
import type { ComponentType, ReactNode } from "react";
import { holdReply, useGaps } from "./api";
import { LONGEST } from "./rules";

interface Props {
  readonly text: string;
  readonly openPage: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}

export default function UseAsAnswer({ text, openPage, ReplyButton }: Props) {
  const { value: gaps = 0 } = useGaps();
  if (gaps === 0 || text.trim() === "" || text.length > LONGEST.answer) return null;
  return (
    <ReplyButton
      onClick={() => {
        holdReply(text);
        openPage("questionnaires", "reply");
      }}
    >
      Use as an answer
    </ReplyButton>
  );
}
