/** The button under a teammate's reply (`teammates.replyButtons`): take it as a draft, and open it. */
import { type ComponentType, type ReactNode, useState } from "react";
import { nameOfMate, replyDraft, useActs, useShown } from "./api";
import { wordsOf } from "./edits";
import { said } from "./rules";
import { usePageClient } from "./shared/page";

interface Props {
  readonly workerId: string;
  readonly replyId: string;
  readonly text: string;
  readonly openSheet: (key: string, item?: string) => void;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
const SHEET = "voice-print/main";
/** Shorter replies are answers, not drafts. */
const DRAFT_WORDS = 25;

export default function ReplyEntry({ workerId, replyId, text, openSheet, ReplyButton }: Props) {
  const { value, refresh } = useShown();
  const { act, problem } = useActs(refresh);
  const client = usePageClient();
  const [busy, setBusy] = useState(false);
  const mine = value?.drafts.find((draft) => draft.id === replyDraft(replyId));
  if (mine === undefined && wordsOf(text) < DRAFT_WORDS) return null;
  const take = async () => {
    setBusy(true);
    const made = await act("take", { id: replyDraft(replyId), text, by: await nameOfMate(client, workerId).catch(() => "A teammate") });
    setBusy(false);
    if (made?.id !== undefined) openSheet(SHEET, made.id);
  };
  if (mine !== undefined) return <ReplyButton onClick={() => openSheet(SHEET, mine.id)}>{mine.state === "done" ? `You made ${said(mine.marks.length)}` : "Keep editing"}</ReplyButton>;
  return (
    <ReplyButton disabled={busy} onClick={() => void take()}>
      {problem ?? "Edit as mine"}
    </ReplyButton>
  );
}
