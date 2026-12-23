/** "Check this plan", under a teammate's reply that holds one (`teammates.replyButtons`). It fills the form in; the user starts it. */
import type { ComponentType, ReactNode } from "react";
import { DRAFT, WRITING } from "./api";
import { type MainScreenLinks, mainScreenOpener } from "./shared/main-screen";
import { LONGEST, looksLikePlan, unmarked } from "./rules";

export default function ReplyButtonEntry({ text, ReplyButton, ...links }: { text: string; ReplyButton: ComponentType<{ onClick: () => void; children: ReactNode }> } & MainScreenLinks) {
  const show = mainScreenOpener(links, "dry-run");
  if (show === undefined || !looksLikePlan(text) || text.length > LONGEST.text) return null;
  const open = () => {
    localStorage.setItem(DRAFT, unmarked(text));
    localStorage.setItem(WRITING, "new");
    show();
  };
  return <ReplyButton onClick={open}>Check this plan</ReplyButton>;
}
