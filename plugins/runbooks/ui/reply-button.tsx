/** "Make a runbook", under a teammate's reply that lists steps (`workstation.replyButtons`). It fills the notes in; the user has the steps drafted. */
import type { ComponentType, ReactNode } from "react";
import type { WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { NOTES } from "./notes";
import { LONGEST } from "./rules";

const LISTED = /^\s*([-*•]|\d+[.)])\s+\S/;
export default function ReplyButtonEntry({ text, ReplyButton, openPage }: { text: string; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> } & Pick<WorkstationLinks, "openPage">) {
  if (text.length > LONGEST.notes || text.split("\n").filter((line) => LISTED.test(line)).length < 3) return null;
  const open = () => {
    // Half-written notes stay, with the reply after them.
    const kept = localStorage.getItem(NOTES)?.trim() ?? "";
    localStorage.setItem(NOTES, kept === "" || kept.includes(text.trim()) ? kept || text : `${kept}\n\n${text}`);
    openPage("runbooks", "notes");
  };
  return <ReplyButton onClick={open}>Make a runbook</ReplyButton>;
}
