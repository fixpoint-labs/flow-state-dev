/** "Make a runbook", under a teammate's reply that lists steps (`teammates.replyButtons`). It fills the notes in; the user has the steps drafted. */
import type { ComponentType, ReactNode } from "react";
import { NOTES } from "./notes";
import { LONGEST } from "./rules";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";

const LISTED = /^\s*([-*•]|\d+[.)])\s+\S/;
export default function ReplyButtonEntry({ text, ReplyButton, ...links }: { text: string; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> } & MainScreenLinks) {
  const show = mainScreenOpener(links, "runbooks");
  if (show === undefined || text.length > LONGEST.notes || text.split("\n").filter((line) => LISTED.test(line)).length < 3) return null;
  const open = () => {
    localStorage.setItem(NOTES, text);
    show("notes");
  };
  return <ReplyButton onClick={open}>Make a runbook</ReplyButton>;
}
