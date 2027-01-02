/** The log across the main area (`workstation.pages`). What is open is in the address, so a reload, Back and a second window land on it. */
import { useCallback } from "react";
import { FeedbackLog } from "./log";

export default function MainPage({ item, openPage }: { item?: string; openPage: (key: string, item?: string) => void }) {
  const open = useCallback((next: string) => openPage("feedback-log", next), [openPage]);
  return (
    <div className="fl-page-frame">
      <FeedbackLog item={item} onOpen={open} />
    </div>
  );
}
