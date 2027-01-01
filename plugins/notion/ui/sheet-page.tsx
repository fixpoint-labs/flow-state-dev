/** One page or database, as it is in Notion now, in the sheet beside Notion Assistant's panel (`workstation.sheets`). */
import { Loading, type WorkstationSheetProps } from "@flow-state-dev/workstation/plugin-ui";
import type { Opened } from "./api";
import { Markdown } from "./markdown";
import { InNotion, Mark, Panel, Pin, settled, useAsked } from "./panel";

export default function PageSheet({ item }: WorkstationSheetProps) {
  return item === undefined ? null : <Panel>{(shown) => <Read id={item} when={settled(shown)} />}</Panel>;
}

const day = (date: string) => new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function Read({ id, when }: { id: string; when: string }) {
  const { value: page, waiting, problem, foot } = useAsked<Opened>("page", { id }, when);
  return (
    <>
      {problem}
      {waiting ? <Loading label="Reading the page" /> : null}
      {page === undefined ? null : (
        <article>
          <header>
            <Mark page={page} />
            <h3>{page.title}</h3>
            <Pin page={page} />
          </header>
          <p className="ntn-soft">
            {[page.path === null ? undefined : `In ${page.path}`, page.edited === null ? undefined : `edited ${day(page.edited)}`].filter(Boolean).map((part) => `${part} · `)}
            <InNotion url={page.url}>Open in Notion</InNotion>
          </p>
          {page.properties.length === 0 ? null : (
            <dl>
              {page.properties.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {page.database ? <Rows page={page} /> : page.text === "" ? <p className="ntn-soft">This page is empty.</p> : <Markdown text={page.text} />}
          {page.cut ? <p className="ntn-soft">The page goes on in Notion.</p> : null}
        </article>
      )}
      {foot}
    </>
  );
}

function Rows({ page: { rows, moreRows } }: { page: Opened }) {
  if (rows.length === 0) return <p className="ntn-soft">No rows to show here.</p>;
  return (
    <>
      <ul className="ntn-rows">
        {rows.map((row) => (
          <li key={row.url}>
            <InNotion url={row.url}>{row.title}</InNotion>
            <span className="ntn-soft">{row.values.join(" · ")}</span>
          </li>
        ))}
      </ul>
      {moreRows ? <p className="ntn-soft">Notion has more rows.</p> : null}
    </>
  );
}
