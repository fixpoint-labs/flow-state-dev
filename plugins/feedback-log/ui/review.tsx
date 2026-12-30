/** What a model suggests, by theme. Nothing here counts until the user accepts it. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { many, useLog } from "./api";
import { CustomerNames, Doubles, Quote, ThemePicker } from "./quote";
import type { ReviewGroup } from "./rules";
import { Progress } from "./sources";

export function Review() {
  const { shown, act, busy, go } = useLog();
  const { groups, loose, count } = shown.review;
  const ready = groups.flatMap((one) => one.requests.map((each) => each.id));
  const fresh = groups.filter((one) => one.theme.state === "proposed").length;
  const active = shown.sources.filter((one) => one.state !== "done" || one.trouble !== null);
  const reading = active.some((one) => one.state === "reading" && !one.stopped);
  const last = shown.sources[0];
  return (
    <>
      <CustomerNames />
      {active.map((one) => (
        <Progress key={one.id} source={one} />
      ))}
      {count === 0 ? (
        reading ? null : (
          <div className="fl-blank">
            <h2>All reviewed</h2>
            <p>{last !== undefined && last.found === 0 && last.trouble === null && last.state === "done" ? `No new requests were found in “${last.title}”.` : "New suggestions come up here when you add feedback."}</p>
            <Button onClick={() => go({ tab: "themes" })}>See themes</Button>
          </div>
        )
      ) : (
        <>
          <header className="fl-review-head">
            <div>
              <h2>{many(count, "request")} to review</h2>
              <p>Nothing counts until you accept it.{fresh === 0 ? "" : ` ${many(fresh, "theme is", "themes are")} new.`}</p>
            </div>
            {ready.length === 0 ? null : (
              <Button look="primary" disabled={busy || reading} onClick={() => void act({ do: "accept", requests: ready }, `Accepted ${many(ready.length, "request")}.`)}>
                Accept all {ready.length}
              </Button>
            )}
          </header>
          {groups.map((one) => (
            <Group key={one.theme.id} group={one} />
          ))}
          {loose.length === 0 ? null : (
            <section className="fl-group" aria-label="Without a theme">
              <header>
                <div>
                  <h3>No theme suggested</h3>
                  <p>Pick one for each, or leave it out.</p>
                </div>
              </header>
              <ul>
                {loose.map((one) => (
                  <Quote key={one.id} one={one} extra={<ThemePicker label="Pick a theme" action="Accept" onPick={(theme, title) => void act({ do: "move", requests: [one.id], theme, title }, "Accepted.")} />} />
                ))}
              </ul>
            </section>
          )}
          <Doubles />
        </>
      )}
    </>
  );
}

function Group({ group: { theme, now, then, requests } }: { group: ReviewGroup }) {
  const { act, busy } = useLog();
  const [title, setTitle] = useState<string>();
  const [moving, setMoving] = useState(false);
  const [room, setRoom] = useState(20);
  const ids = requests.map((one) => one.id);
  const fresh = theme.state === "proposed";
  return (
    <section className="fl-group" data-new={fresh || undefined} aria-label={theme.title}>
      <header>
        <div>
          {title === undefined ? (
            <h3>
              {theme.title}
              {fresh ? <span className="fl-chip" data-tone="new">New theme</span> : null}
            </h3>
          ) : (
            <form
              className="fl-inline"
              onSubmit={(event) => {
                event.preventDefault();
                void act({ do: "editTheme", id: theme.id, title, about: theme.about }).then((held) => held && setTitle(undefined));
              }}
            >
              <input className="wsp-field" aria-label="Name of the theme" value={title} maxLength={80} autoFocus onChange={(event) => setTitle(event.target.value)} />
              <Button type="submit" disabled={busy || title.trim() === ""}>
                Save
              </Button>
              <Button look="quiet" onClick={() => setTitle(undefined)}>
                Cancel
              </Button>
            </form>
          )}
          <p>
            {fresh ? many(then, "customer") : then === now ? `Stays at ${many(now, "customer")}: they asked before` : `${now.toLocaleString("en")} → ${many(then, "customer")}`}
            {fresh && theme.about !== "" ? `. ${theme.about}` : ""}
          </p>
        </div>
        <div className="fl-group-acts">
          {fresh && title === undefined ? (
            <Button look="quiet" onClick={() => setTitle(theme.title)}>
              Rename
            </Button>
          ) : null}
          <Button look="quiet" aria-expanded={moving} onClick={() => setMoving(!moving)}>
            Move
          </Button>
          {requests.length === 1 ? null : (
            <Button look="quiet" disabled={busy} aria-label={`Leave out all ${requests.length} for ${theme.title}`} onClick={() => void act({ do: "skip", requests: ids }, `Left ${many(ids.length, "request")} out of the log.`)}>
              Leave all out
            </Button>
          )}
          <Button disabled={busy} aria-label={`Accept ${requests.length} for ${theme.title}`} onClick={() => void act({ do: "accept", requests: ids }, `Accepted ${many(ids.length, "request")} for ${theme.title}.`)}>
            Accept{requests.length > 1 ? ` ${requests.length}` : ""}
          </Button>
        </div>
      </header>
      {moving ? (
        <div className="fl-change">
          <ThemePicker label={requests.length === 1 ? "Move it to a theme" : `Move all ${requests.length} to a theme`} but={theme.id} onPick={(to, name) => void act({ do: "move", requests: ids, theme: to, title: name }, `Moved ${many(ids.length, "request")}.`)} />
        </div>
      ) : null}
      <ul>
        {requests.slice(0, room).map((one) => (
          <Quote key={one.id} one={one} />
        ))}
      </ul>
      {requests.length > room ? (
        <Button look="quiet" onClick={() => setRoom(Infinity)}>
          Show all {requests.length}
        </Button>
      ) : null}
    </section>
  );
}
