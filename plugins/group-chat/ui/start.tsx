/** Starting a chat: who is in it, and the first message. Before there is any chat, it also shows what one looks like. */
import { useClient } from "@flow-state-dev/react";
import { Loading } from "@flow-state-dev/workstation/plugin-ui";
import { useState } from "react";
import { FLOW, openChat, type Team } from "./api";
import { Composer } from "./composer";
import { PluginIcon } from "./icon";
import { Line } from "./lines";
import { PeoplePicker } from "./people";
import { FEWEST } from "./rules";
import { SAMPLE, sampleOf } from "./sample";

export function Start({ team, first, onOpen }: { team: Team; first: boolean; onOpen: (id: string) => void }) {
  const client = useClient();
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const people = chosen.map(team.of);
  const start = async (message: string) => {
    const id = await openChat(client, chosen);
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
        {team.ready ? <PeoplePicker people={team.all.filter(({ offered }) => offered)} chosen={chosen} onChange={setChosen} /> : <Loading label="Loading your team" />}
      </section>
      <section aria-label="First message">
        <h3>First message</h3>
        <Composer draft="new" people={people} placeholder="What should they talk about?" sendWord="Start chat" onSend={start} disabled={chosen.length < FEWEST}>
          {chosen.length < FEWEST ? <span className="gc-state">Pick at least {FEWEST} teammates</span> : null}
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
