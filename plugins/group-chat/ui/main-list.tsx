/** The chats, beside the page. Workstation keeps this mounted while another list is shown or the panel is folded, so it also takes up a chat that was cut off. */
import { Button, Loading, Problem, Screen, type WorkstationSidebarProps } from "@flow-state-dev/workstation/plugin-ui";
import { inChat, type Team, useChats, useTakeUp, useTeammates } from "./api";
import { Faces, listed } from "./parts";
import { answering, type Chat, isNew, USER } from "./rules";
import "./group-chat.css";

const PAGE = "group-chat";

/** What a row says under its name: who is at it now, else the last line. */
function standing(chat: Chat, team: Team): string {
  const now = answering(chat);
  const of = inChat(team, chat);
  if (now !== undefined) return `${of(now.worker).name} is answering`;
  if (chat.round.state === "choosing") return "Choosing who answers";
  if (chat.round.state === "held") return "Waiting for you: keep going?";
  const last = chat.recent.at(-1);
  if (last === undefined) return listed(chat.people.map((id) => of(id).name));
  return `${last.by === USER ? "You" : of(last.by).name}: ${last.text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim()}`;
}

export default function MainList({ page, openPage }: WorkstationSidebarProps) {
  const { value, failed, refresh } = useChats();
  const team = useTeammates();
  useTakeUp(value?.chats);
  const open = page?.key === PAGE ? page.item : undefined;
  return (
    <Screen accent="teal" className="gc-side">
      <Button onClick={() => openPage(PAGE)}>New group chat</Button>
      {failed === undefined || value !== undefined ? null : <Problem onRetry={refresh}>Your chats didn't load.</Problem>}
      {value === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : value.chats.length === 0 ? (
        <p className="gc-quiet">Your group chats will be listed here.</p>
      ) : (
        <ul>
          {value.chats.map((chat) => (
            <li key={chat.id}>
              <button type="button" aria-current={open === chat.id ? "page" : undefined} data-new={(isNew(chat) && open !== chat.id) || undefined} onClick={() => openPage(PAGE, chat.id)}>
                <strong>
                  {chat.title || "New group chat"}
                  {isNew(chat) && open !== chat.id ? <span className="gc-new" role="img" aria-label="New" /> : null}
                </strong>
                <small>{standing(chat, team)}</small>
                <Faces people={chat.people.map(inChat(team, chat))} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
