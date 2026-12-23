/** "Check this plan", under a teammate's reply that holds one (`teammates.replyButtons`). It fills the form in; the user starts it. */
import type { ComponentType, ReactNode } from "react";
import { DRAFT, WRITING } from "./api";
import { LONGEST, looksLikePlan, unmarked } from "./rules";

export default function ReplyButtonEntry({ text, openSheet, ReplyButton }: { text: string; openSheet: (key: string, item?: string) => void; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> }) {
  if (!looksLikePlan(text) || text.length > LONGEST.text) return null;
  const open = () => {
    localStorage.setItem(DRAFT, unmarked(text));
    localStorage.setItem(WRITING, "new");
    openSheet("dry-run/plan");
  };
  return <ReplyButton onClick={open}>Check this plan</ReplyButton>;
}
