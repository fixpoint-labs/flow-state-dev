/** "Check this plan", under a teammate's reply that holds one (`workstation.replyButtons`). It fills the form in; the user starts it. */
import type { ComponentType, ReactNode } from "react";
import { DRAFT, WRITING } from "./api";
import type { Links } from "./shared/page";
import { LONGEST, looksLikePlan, unmarked } from "./rules";

export default function ReplyButtonEntry({ text, ReplyButton, openPage }: { text: string; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> } & Pick<Links, "openPage">) {
  if (!looksLikePlan(text) || text.length > LONGEST.text) return null;
  const open = () => {
    localStorage.setItem(DRAFT, unmarked(text));
    localStorage.setItem(WRITING, "new");
    openPage("dry-run");
  };
  return <ReplyButton onClick={open}>Check this plan</ReplyButton>;
}
