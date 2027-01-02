/** The list beside the page (`workstation.sidebars`): everything kept, by kind, newest change first. What it opens is on the page. */
import { useState } from "react";
import { Button, Loading, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useMatches, useList, useTemplates, useWorking } from "./api";
import { exactly, Sign, when } from "./bits";
import { useKinds } from "./kinds";
import { talkIn, type Listed } from "./rules";
import type { Template } from "./templates";
import "./artifacts.css";

/** With this many, a list needs a search. */
const MANY = 6;
/** A kind shows this many until the user wants all. */
const SHORT = 8;

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  const { artifacts, failed, refresh } = useList();
  const { templates = [] } = useTemplates();
  const [search, setSearch] = useState("");
  const opened = page?.key === "artifacts" ? page.item : undefined;
  const session = talkIn(opened);
  const item = session === undefined ? opened : artifacts?.find((one) => one.chat === session)?.id;
  return (
    <Screen accent="teal" className="af-root af-side">
      <Button onClick={() => openPage("artifacts", "new")}>New</Button>
      {failed === undefined ? null : <Problem onRetry={refresh}>{artifacts === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
      {artifacts === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : artifacts.length === 0 && templates.length === 0 ? (
        <p className="af-quiet">Nothing kept yet.</p>
      ) : (
        <>
          {artifacts.length < MANY ? null : <input type="search" className="wsp-field" aria-label="Search artifacts" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />}
          <Groups artifacts={artifacts} search={search} item={item} onOpen={(id) => openPage("artifacts", id)} />
          <Templates templates={templates.filter((one) => `${one.name} ${one.use}`.toLowerCase().includes(search.trim().toLowerCase()))} item={item} onOpen={(id) => openPage("artifacts", id)} />
        </>
      )}
    </Screen>
  );
}

function Templates({ templates, item, onOpen }: { templates: readonly Template[]; item?: string; onOpen: (id: string) => void }) {
  if (templates.length === 0) return null;
  return (
    <section aria-label="Templates">
      <h3>Templates</h3>
      <ul>
        {templates.map((one) => (
          <li key={one.id}>
            <button type="button" title={one.use} aria-current={one.id === item ? "page" : undefined} onClick={() => onOpen(one.id)}>
              <Sign kind={one.kind} />
              <span>{one.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Groups({ artifacts, search, item, onOpen }: { artifacts: readonly Listed[]; search: string; item?: string; onOpen: (id: string) => void }) {
  const kinds = useKinds();
  const working = useWorking();
  const { found, searching } = useMatches(artifacts, search);
  const [whole, setWhole] = useState<readonly string[]>([]);
  if (found.length === 0)
    return (
      <p className="af-quiet" role="status">
        {searching ? "Searching" : "Nothing here matches."}
      </p>
    );
  const known = new Set(kinds.map((kind) => kind.id));
  // A kind whose plugin was removed still has its artifacts.
  const groups = [...kinds.map(({ id, plural }) => ({ id, plural, all: found.filter((one) => one.kind === id) })), { id: "", plural: "Other", all: found.filter((one) => !known.has(one.kind)) }];
  return groups.map(({ id, plural, all }) => {
    if (all.length === 0) return null;
    // The open one is always there to see.
    const shown = search.trim() !== "" || whole.includes(id) ? all : all.filter((one, at) => at < SHORT || one.id === item);
    return (
      <section key={id} aria-label={plural}>
        <h3>{plural}</h3>
        <ul>
          {shown.map((one) => (
            <li key={one.id}>
              <button type="button" title={one.title} aria-current={one.id === item ? "page" : undefined} onClick={() => onOpen(one.id)}>
                <Sign kind={one.kind} />
                <span>{one.title}</span>
                {one.chat !== undefined && working.has(one.chat) ? <small>Working</small> : one.sample ? <small>Sample</small> : <time dateTime={new Date(one.at).toISOString()} title={exactly(one.at)}>{when(one.at)}</time>}
              </button>
            </li>
          ))}
        </ul>
        {shown.length === all.length ? null : (
          <Button look="quiet" onClick={() => setWhole([...whole, id])}>
            Show all {all.length}
          </Button>
        )}
      </section>
    );
  });
}
