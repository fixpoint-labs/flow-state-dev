import { viewRef } from "@flow-state-dev/client";
import { useView } from "@flow-state-dev/react";

export default function ThreadSheet({ item }: { item?: string }) {
  const list = useView(viewRef("poc-threads", "list"), {} as never, { pollIntervalMs: 2_000 });
  const thread = (list.value as { threads: { replyId: string; workerId: string; text: string }[] } | undefined)?.threads.find((each) => each.replyId === item);
  return thread === undefined ? null : <div data-poc-thread={item}><p>{`About a reply from ${thread.workerId}`}</p><blockquote>{thread.text}</blockquote></div>;
}
