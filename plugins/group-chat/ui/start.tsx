/** Starting a chat: who is in it, and the first message. Before there is any chat, it also shows what one looks like. */
import { useClient } from "@flow-state-dev/react";
import { Loading } from "@flow-state-dev/workstation/plugin-ui";
import { useState } from "react";
import { FLOW, inChat, openChat, type Team } from "./api";
import { Composer } from "./composer";
import { PluginIcon } from "./icon";
import { Line } from "./lines";
import { PeoplePicker, wrongWith } from "./people";
import type { Group } from "./rules";
import { SAMPLE, sampleOf } from "./sample";

const NOBODY: Group = { people: [], setup: {} };
/** Who was picked for a chat not yet started, kept while the user looks at another page: what they wrote for each would be lost. */
let picked = NOBODY;

export function Start({ team, first, onOpen }: { team: Team; first: boolean; onOpen: (id: string) => void }) {
  const client = useClient();
  const [group, setGroup] = useState(picked);
  const pick = (next: Group) => setGroup((picked = next));
  const wrong = wrongWith(group, team);
  const start = async (message: string) => {
    const id = await openChat(client, group);
    picked = NOBODY;
    await client.flow(FLOW).send("respond", { message }, { sessionId: id });
    onOpen(id);
  };
  return (
    <div className="gc-start">
      <header>
        {first ? <PluginIcon size={56} /> : null}
        <h2>{first ? "Put a few teammates in one chat" : "New group chat"}</h2>
        <p>You write to the group, and those it concerns answer. They read each other, and can bring each other in.</p>
      </header>
      <section aria-label="Who is in it">
        <h3>Who is in it</h3>
        {team.ready ? <PeoplePicker team={team} group={group} onChange={pick} /> : <Loading label="Loading your team" />}
      </section>
      <section aria-label="First message">
        <h3>First message</h3>
        <Composer draft="new" people={group.people.map(inChat(team, group))} placeholder="What should they talk about?" sendWord="Start chat" onSend={start} disabled={wrong !== undefined}>
          {wrong === undefined ? null : <span className="gc-state">{wrong}</span>}
        </Composer>
      </section>
      {first ? (
        <section className="gc-sample" aria-label="A sample chat">
          <h3>What it looks like</h3>
          <div>
            {SAMPLE.map((entry) => (
              <Line key={entry.id} entry={entry} of={sampleOf} people={[]} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
