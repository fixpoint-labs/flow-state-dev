/** One theme: who asked and in what words, its task, and who to tell once it ships. */
import { useMemo, useState } from "react";
import { Button, Loading, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { copy, dayWords, many, today, useLog, usePage, useTeamTasks } from "./api";
import { themeMarkdown, toTabs } from "./csv";
import { Choose, CustomerNames, Doubles, Proof, Quote } from "./quote";
import type { Link, RequestLine, ThemePage } from "./rules";

export function ThemePageView({ id, onGone }: { id: string; onGone: () => void }) {
  const { page, failed, refresh } = usePage<ThemePage>("theme", id);
  const { act, busy, go, notice } = useLog();
  const [open, setOpen] = useState<"edit" | "link" | "merge" | "delete">();
  const groups = useMemo(() => byCustomer(page?.requests ?? []), [page]);
  if (page === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This theme didn’t load.</Problem>;
  if (page === null) return <p className="fl-none">This theme isn’t here any more.</p>;
  const { theme } = page;
  const toggle = (what: typeof open) => setOpen(open === what ? undefined : what);
  const facts = [
    many(theme.customers, "customer"),
    `${theme.recent} in the last 30 days`,
    theme.last === null ? null : `last asked ${dayWords(theme.last)}`,
    theme.unnamed === 0 ? null : `${many(theme.unnamed, "request")} with no name`,
    theme.undated === 0 ? null : `${many(theme.undated, "request")} with no date`,
  ].filter((one) => one !== null);
  return (
    <article className="fl-page">
      <CustomerNames />
      <header className="fl-page-head">
        <div>
          <h2>{theme.title}</h2>
          {theme.about === "" ? null : <p>{theme.about}</p>}
          <p className="fl-facts">{facts.join(" · ")}</p>
        </div>
        <div className="fl-group-acts">
          <Button onClick={() => void copy(themeMarkdown(theme, page.requests)).then((held) => notice(held ? "Copied as a brief to paste anywhere." : "The browser didn’t allow copying."))}>Copy brief</Button>
          {theme.state === "shipped" ? (
            <Button disabled={busy} onClick={() => void act({ do: "ship", id: theme.id, on: null }, "Open again.")}>
              Reopen
            </Button>
          ) : (
            <Button look="primary" disabled={busy} onClick={() => void act({ do: "ship", id: theme.id, on: today() }, "Marked as shipped.")}>
              Mark as shipped
            </Button>
          )}
        </div>
      </header>
      {theme.again > 0 ? (
        <p className="fl-flag">
          Shipped {dayWords(theme.shippedOn)}, and asked for {theme.again === 1 ? "once" : `${theme.again} times`} since.
        </p>
      ) : null}
      {page.proof === null ? null : (
        <Proof {...page.proof}>
          <button type="button" className="fl-link" onClick={() => go({ release: page.proof!.release.id })}>
            {page.proof.release.title}
          </button>
        </Proof>
      )}
      <div className="fl-cols">
        <aside className="fl-aside" aria-label="About this theme">
          <TaskLine theme={page.theme} onEdit={() => toggle("link")} open={open === "link"} />
          {open === "link" ? <LinkForm link={theme.link} onSave={(link) => void act({ do: "link", id: theme.id, link }, link === null ? "Link removed." : "Linked.").then((held) => held && setOpen(undefined))} /> : null}
          <footer className="fl-manage">
            <Button look="quiet" aria-expanded={open === "edit"} onClick={() => toggle("edit")}>
              Edit
            </Button>
            <Button look="quiet" aria-expanded={open === "merge"} onClick={() => toggle("merge")}>
              Merge
            </Button>
            <Button look="quiet" aria-expanded={open === "delete"} onClick={() => toggle("delete")}>
              Delete
            </Button>
          </footer>
          {open === "edit" ? <EditForm title={theme.title} about={theme.about} onSave={(title, about) => void act({ do: "editTheme", id: theme.id, title, about }, "Saved.").then((held) => held && setOpen(undefined))} /> : null}
          {open === "merge" ? (
            <div className="fl-panel">
              <p>Its requests are counted in the other theme. You can split it off again.</p>
              <MergePicker but={theme.id} onPick={(into, title) => void act({ do: "mergeTheme", id: theme.id, into }, `Merged into “${title}”.`).then((held) => held && onGone())} />
            </div>
          ) : null}
          {open === "delete" ? (
            <div className="fl-panel">
              <p>{theme.requests === 0 ? "It holds no requests." : `Its ${many(theme.requests, "request")} ${theme.requests === 1 ? "goes" : "go"} back to Review. No quote is lost.`}</p>
              <Button look="danger" disabled={busy} onClick={() => void act({ do: "removeTheme", id: theme.id }, `Deleted “${theme.title}”.`).then((held) => held && onGone())}>
                Delete theme
              </Button>
            </div>
          ) : null}
          <Doubles only={new Set(groups.map((one) => one.id))} />
          {page.merged.length === 0 ? null : (
            <section aria-label="Merged into this theme">
              <h3 className="fl-heading">Merged into this theme</h3>
              <ul className="fl-lines">
                {page.merged.map((one) => (
                  <li key={one.id}>
                    <span>
                      {one.title} <small>{many(one.requests, "request")}</small>
                    </span>
                    <Button look="quiet" disabled={busy} aria-label={`Split ${one.title} off`} onClick={() => void act({ do: "splitTheme", id: one.id }, `“${one.title}” is a theme of its own again.`)}>
                      Split off
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
        <div className="fl-main">
          {theme.state === "shipped" ? <PeopleToTell page={page} /> : null}
          <section aria-label="Who asked">
            <h3 className="fl-heading">Who asked</h3>
            {groups.length === 0 ? <p className="fl-none">Nobody yet.</p> : null}
            {groups.map((one) => (
              <div key={one.id} className="fl-who">
                {one.name === null ? (
                  <h4>No name</h4>
                ) : (
                  <h4>
                    <button type="button" className="fl-title" onClick={() => go({ customer: one.id })}>
                      {one.name}
                    </button>
                  </h4>
                )}
                <ul>
                  {one.requests.map((each) => (
                    <Quote key={each.id} one={each} heading={false} />
                  ))}
                </ul>
              </div>
            ))}
          </section>
        </div>
      </div>
    </article>
  );
}

function byCustomer(list: readonly RequestLine[]): { id: string; name: string | null; requests: RequestLine[] }[] {
  const out = new Map<string, { id: string; name: string | null; requests: RequestLine[] }>();
  for (const one of list) {
    const id = one.customer?.id ?? "";
    if (!out.has(id)) out.set(id, { id, name: one.customer?.name ?? null, requests: [] });
    out.get(id)!.requests.push(one);
  }
  return [...out.values()].sort((a, b) => Number(a.name === null) - Number(b.name === null));
}

function MergePicker({ but, onPick }: { but: string; onPick: (id: string, title: string) => void }) {
  const { shown } = useLog();
  const others = shown.themes.filter((one) => one.id !== but);
  if (others.length === 0) return <p className="fl-none">There is no other theme.</p>;
  return (
    <Choose label="Pick a theme" action="Merge" onPick={(value) => onPick(value, others.find((one) => one.id === value)!.title)}>
      {[...others].sort((a, b) => a.title.localeCompare(b.title)).map((one) => (
        <option key={one.id} value={one.id}>
          {one.title}
        </option>
      ))}
    </Choose>
  );
}
function EditForm({ title: was, about: had, onSave }: { title: string; about: string; onSave: (title: string, about: string) => void }) {
  const { busy } = useLog();
  const [title, setTitle] = useState(was);
  const [about, setAbout] = useState(had);
  return (
    <form
      className="fl-panel fl-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(title, about);
      }}
    >
      <label>
        Name
        <input className="wsp-field" value={title} maxLength={80} autoFocus onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label>
        What belongs in it <small>New feedback is matched by this</small>
        <input className="wsp-field" value={about} maxLength={200} onChange={(event) => setAbout(event.target.value)} />
      </label>
      <Button type="submit" look="primary" disabled={busy || title.trim() === ""}>
        Save
      </Button>
    </form>
  );
}

/** The theme's task, and whether it is done. */
function TaskLine({ theme, open, onEdit }: { theme: ThemePage["theme"]; open: boolean; onEdit: () => void }) {
  const { act, busy } = useLog();
  const { tasks, answered } = useTeamTasks();
  const { link } = theme;
  const task = link?.task == null ? undefined : tasks?.find((one) => one.id === link.task!.taskId && one.ownerSessionId === link.task!.sessionId);
  const done = task?.status === "done";
  return (
    <div className="fl-task">
      <span>
        {link === null ? (
          "No task linked."
        ) : link.url !== null ? (
          <a href={link.url} target="_blank" rel="noreferrer noopener">
            {link.title || link.url}
          </a>
        ) : (
          <>
            {link.title}
            <span className="fl-chip" data-tone={done ? "done" : undefined}>
              {task === undefined ? (answered && tasks !== undefined ? "No longer there" : "Team task") : done ? "Done" : task.status === "failed" ? "Failed" : "Not done yet"}
            </span>
          </>
        )}
      </span>
      {done && theme.state !== "shipped" ? (
        <Button disabled={busy || !answered} onClick={() => void act({ do: "ship", id: theme.id, on: today() }, "Marked as shipped.")}>
          The task is done. Mark as shipped
        </Button>
      ) : null}
      <Button look="quiet" aria-expanded={open} onClick={onEdit}>
        {link === null ? "Link a task" : "Change link"}
      </Button>
    </div>
  );
}
function LinkForm({ link, onSave }: { link: Link | null; onSave: (link: Link | null) => void }) {
  const { busy } = useLog();
  const { tasks } = useTeamTasks();
  const [url, setUrl] = useState(link?.url ?? "");
  const [title, setTitle] = useState(link?.url == null ? "" : link.title);
  const address = url.trim();
  return (
    <div className="fl-panel fl-form">
      {tasks === undefined || tasks.length === 0 ? null : (
          <Choose
            label="Pick one of the team’s tasks"
            action="Link"
            onPick={(value) => {
              const task = tasks.find((one) => one.id === value)!;
              onSave({ title: task.title, url: null, task: { sessionId: task.ownerSessionId, taskId: task.id } });
            }}
          >
            {tasks.slice(0, 200).map((one) => (
              <option key={one.id} value={one.id}>
                {one.title}
              </option>
            ))}
          </Choose>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ title: title.trim() || address.replace(/^https?:\/\//, ""), url: address, task: null });
        }}
      >
        <label>
          Or an address <small>An issue in Linear, Jira or GitHub</small>
          <input className="wsp-field" type="url" placeholder="https://" value={url} onChange={(event) => setUrl(event.target.value)} />
        </label>
        <label>
          Its name <small>Optional</small>
          <input className="wsp-field" value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <div className="fl-inline">
          <Button type="submit" look="primary" disabled={busy || address === ""}>
            Link
          </Button>
          {link === null ? null : (
            <Button look="quiet" disabled={busy} onClick={() => onSave(null)}>
              Remove link
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

/** Everyone who asked, now that it is out. */
function PeopleToTell({ page: { theme, tell } }: { page: ThemePage }) {
  const { act, go, notice } = useLog();
  const left = tell.filter((one) => !one.told);
  const list = () => toTabs([["Customer", "Person", "Email", "What they said", "Said on", "Told"], ...tell.flatMap((one) => (one.people.length === 0 ? [{ name: "", email: "" }] : one.people).map((who) => [one.name, who.name, who.email, one.quote, one.date, one.told ? "yes" : "no"]))]);
  return (
    <section className="fl-tell" aria-label="People to tell">
      <header>
        <h3 className="fl-heading">People to tell</h3>
        <span>{tell.length === 0 ? "" : left.length === 0 ? "Everyone is told" : `${left.length} of ${tell.length} left`}</span>
        {tell.length === 0 ? null : (
          <>
          {left.length === 0 ? null : (
            <Button look="quiet" onClick={() => go({ tab: "releases" })}>
              Write replies
            </Button>
          )}
          <Button look="quiet" onClick={() => void copy(list()).then((held) => notice(held ? "Copied. It pastes into a spreadsheet." : "The browser didn’t allow copying."))}>
            Copy list
          </Button>
          </>
        )}
      </header>
      {tell.length === 0 ? <p className="fl-none">None of these requests has a customer’s name.</p> : null}
      <ul>
        {tell.map((one) => (
          <li key={one.id} data-told={one.told || undefined}>
            <label>
              <input type="checkbox" checked={one.told} onChange={(event) => void act({ do: "tell", themes: [theme.id], customer: one.id, told: event.target.checked })} />
              <span className="wsp-hidden">Told</span>
              <span>
                <strong>{one.name}</strong>
                {one.people.map((who) => (
                  <small key={`${who.name} ${who.email}`}>
                    {who.name === one.name ? "" : who.name} {who.email}
                  </small>
                ))}
              </span>
            </label>
            <div>
              <blockquote>{one.quote}</blockquote>
              {one.since === null ? null : <p className="fl-flag">Said after it shipped: “{one.since}”</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
