/** Group Chat's page: the open chat, or a new one. Which chat is open is in the page's address. */
import { Button, Loading, Problem, Screen, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { useEffect, useState } from "react";
import { useChats, useTakeUp, useTeammates } from "./api";
import { ChatScreen } from "./chat";
import { Start } from "./start";
import "./group-chat.css";

const PAGE = "group-chat";

export default function MainPage({ item, openPage }: WorkstationPageProps) {
  const { value, failed, refresh } = useChats();
  const team = useTeammates();
  useTakeUp(value?.chats);
  const chat = value?.chats.find(({ id }) => id === item);
  return (
    <Screen accent="teal" className="gc-page">
      {failed === undefined ? null : <Problem onRetry={refresh}>{value === undefined ? "Your chats didn't load." : "This may be out of date."}</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : item === undefined ? (
        <Start team={team} first={value.chats.length === 0} onOpen={(id) => (refresh(), openPage(PAGE, id))} />
      ) : chat === undefined ? (
        <Missing onNew={() => openPage(PAGE)} />
      ) : (
        <ChatScreen key={chat.id} chat={chat} team={team} refresh={refresh} onGone={() => (refresh(), openPage(PAGE))} />
      )}
    </Screen>
  );
}

/** The address names a chat that isn't in the list: opened a moment ago, or deleted. */
function Missing({ onNew }: { onNew: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSure(true), 3_000);
    return () => clearTimeout(timer);
  }, []);
  if (!sure) return <Loading label="Loading this chat" />;
  return (
    <div className="gc-missing">
      <p>This chat isn't here. It may have been deleted.</p>
      <Button onClick={onNew}>New group chat</Button>
    </div>
  );
}
