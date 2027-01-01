/** The button under a teammate's reply (`workstation.replyButtons`): open it as a document to review. */
import { type ComponentType, type ReactNode, useState } from "react";
import { useClient } from "@flow-state-dev/react";
import { startOf, useList, useRunner } from "./api";

interface Props {
  readonly openPage: (key: string, item?: string) => void;
  readonly workerId: string;
  readonly sessionId: string;
  readonly replyId: string;
  readonly text: string;
  readonly ReplyButton: ComponentType<{ onClick: () => void; disabled?: boolean; children: ReactNode }>;
}
/** Shorter replies are answers, not drafts. */
const DRAFT_WORDS = 40;

export default function ReplyEntry({ ReplyButton, openPage, ...reply }: Props) {
  const { reviews } = useList();
  const run = useRunner();
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const open = (id: string) => openPage("draft-review", id);
  const mine = reviews?.find((one) => one.source?.kind === "reply" && one.source.id === reply.replyId);
  if (mine !== undefined) return <ReplyButton onClick={() => open(mine.id)}>{mine.approved === mine.version ? `Approved, version ${mine.version}` : `In review, version ${mine.version}`}</ReplyButton>;
  if (reviews === undefined || reply.text.trim().split(/\s+/).length < DRAFT_WORDS) return null;
  const start = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const made = await run<{ id?: string; refused?: string }>("open", { ...(await startOf(client, reply)) });
      if (made.id === undefined) setProblem(made.refused ?? "The review wasn't started");
      else open(made.id);
    } catch {
      setProblem("That didn't work. Try again");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ReplyButton disabled={busy} onClick={() => void start()}>
        Review
      </ReplyButton>
      {/* The app draws the button as an icon, so what went wrong stands beside it. */}
      {problem === undefined ? null : (
        <span role="alert" style={{ alignSelf: "center", fontSize: 12 }}>
          {problem}
        </span>
      )}
    </>
  );
}
