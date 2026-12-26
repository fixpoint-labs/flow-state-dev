/** The button under a teammate's reply (`teammates.replyButtons`): puts the reply in the paste box, where the user looks at it before anything reads it. */
import type { ComponentType, ReactNode } from "react";
import { keepDraft, readDraft } from "./api";
import { LONGEST } from "./rules";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";

interface Props extends MainScreenLinks {
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
/** Shorter than this, a reply holds no notes. */
const SHORT = 80;

export default function FindInReply({ text, openPage, openSheet, ReplyButton }: Props) {
  const show = mainScreenOpener({ openPage, openSheet }, "follow-ups");
  if (show === undefined || text.trim().length < SHORT || text.length > LONGEST.text) return null;
  const open = () => {
    const draft = readDraft();
    // Notes typed before stay: the reply goes below them, once.
    if (!draft.text.includes(text)) keepDraft({ ...draft, text: draft.text.trim() === "" ? text : `${draft.text}\n\n${text}` });
    show("add");
  };
  return <ReplyButton onClick={open}>Find follow-ups</ReplyButton>;
}
