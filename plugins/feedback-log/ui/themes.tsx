/** The themes: how many customers asked for each, how lately, and what this week changed. */
import { useState } from "react";
import { copy, dayWords, many, save, useEverything, useLog } from "./api";
import { fileName, requestsCsv, themeMarkdown } from "./csv";
import type { ThemeLine } from "./rules";
import { errorText } from "./shared/page";
import { Button } from "./shared/parts";

type Sort = "customers" | "recent" | "last" | "title";
const ORDER: Record<Sort, (a: ThemeLine, b: ThemeLine) => number> = {
  customers: (a, b) => b.customers - a.customers || b.requests - a.requests,
  recent: (a, b) => b.recent - a.recent || b.customers - a.customers,
  last: (a, b) => (b.last ?? "").localeCompare(a.last ?? ""),
  title: (a, b) => a.title.localeCompare(b.title),
};

export function Themes() {
  const { shown, go, notice } = useLog();
  const everything = useEverything();
  const [sort, setSort] = useState<Sort>("customers");
  const [which, setWhich] = useState<"open" | "shipped">("open");
  const [search, setSearch] = useState("");
  const [working, setWorking] = useState(false);
  const shipped = shown.themes.filter((one) => one.state === "shipped");
  const list = shown.themes
    .filter((one) => (which === "shipped") === (one.state === "shipped"))
    .filter((one) => `${one.title} ${one.about}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort(ORDER[sort]);
  const again = shipped.filter((one) => one.again > 0);
  const reading = shown.sources.some((one) => one.state === "reading" && !one.stopped);
  const out = async (how: "copy" | "csv") => {
    setWorking(true);
    try {
      const all = await everything();
      if (how === "csv") save(`${fileName("requests")}.csv`, requestsCsv(all), "text/csv");
      else {
        const text = list.map((theme) => themeMarkdown(theme, all.filter((one) => one.theme?.id === theme.id), 6)).join("\n\n");
        notice((await copy(text)) ? `Copied ${many(list.length, "theme")} as Markdown.` : "The browser didn’t allow copying.");
      }
    } catch (error) {
      notice(errorText(error));
    } finally {
      setWorking(false);
    }
  };
  if (shown.themes.length === 0)
    return (
      <div className="fl-blank">
        <h2>{reading ? "Reading your feedback" : "No themes yet"}</h2>
        <p>{shown.review.count > 0 ? `${many(shown.review.count, "request")} ${shown.review.count === 1 ? "is" : "are"} waiting. Themes start to count once you accept them.` : reading ? "Suggested themes come up in Review." : "They come from the feedback you add."}</p>
        <Button look="primary" onClick={() => go(shown.review.count > 0 || reading ? { tab: "review" } : { add: true })}>
          {shown.review.count > 0 ? `Review ${shown.review.count}` : reading ? "Go to Review" : "Add feedback"}
        </Button>
      </div>
    );
  const head = (key: Sort, name: string, className?: string) => (
    <th scope="col" className={className} aria-sort={sort === key ? (key === "title" ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => setSort(key)}>
        {name}
        <span aria-hidden="true">{sort === key ? (key === "title" ? "↑" : "↓") : ""}</span>
      </button>
    </th>
  );
  return (
    <>
      <p className="fl-week">
        {shown.week.requests === 0 ? (shown.review.count === 0 ? "Nobody asked for anything in the last seven days." : null) : `Asked in the last seven days: ${many(shown.week.requests, "request")} from ${many(shown.week.customers, "customer")}.`}
        {shown.review.count === 0 ? null : (
          <>
            {" "}
            <button type="button" className="fl-link" onClick={() => go({ tab: "review" })}>
              {shown.week.requests === 0 ? many(shown.review.count, "request waits", "requests wait") : many(shown.review.count, "more waits", "more wait")} for review
            </button>
            .
          </>
        )}
      </p>
      {again.length === 0 ? null : (
        <p className="fl-flag">
          Shipped, and asked for again since:{" "}
          {again.map((one, i) => (
            <span key={one.id}>
              {i === 0 ? "" : ", "}
              <button type="button" className="fl-link" onClick={() => go({ theme: one.id })}>
                {one.title}
              </button>{" "}
              ({one.again})
            </span>
          ))}
        </p>
      )}
      <div className="fl-tools">
        <div className="fl-switch" role="group" aria-label="Which themes">
          {(["open", "shipped"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={which === key} onClick={() => setWhich(key)}>
              {key === "open" ? "Open" : "Shipped"} <span>{key === "open" ? shown.themes.length - shipped.length : shipped.length}</span>
            </button>
          ))}
        </div>
        <input type="search" className="fl-field" placeholder="Find a theme" aria-label="Find a theme" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {list.length === 0 ? (
        <p className="fl-none">{search.trim() !== "" ? "No theme matches that." : which === "shipped" ? "Nothing shipped yet. Open a theme and mark it as shipped to get the list of people to tell." : "No open themes."}</p>
      ) : (
        <table className="fl-table">
          <thead>
            <tr>
              {head("title", "Theme")}
              {head("customers", "Customers", "fl-num")}
              {head("recent", "30 days", "fl-num fl-roomy")}
              {head("last", "Last asked", "fl-num fl-wide")}
            </tr>
          </thead>
          <tbody>
            {list.map((one) => (
              // The name is the button; the row only makes it easier to hit.
              <tr key={one.id} onClick={() => go({ theme: one.id })}>
                <th scope="row">
                  <button type="button" className="fl-title" onClick={(event) => (event.stopPropagation(), go({ theme: one.id }))}>
                    {one.title}
                  </button>
                  <span className="fl-sub">
                    {one.state === "shipped" ? (
                      <>
                        <span className="fl-chip" data-tone="done">
                          Shipped {dayWords(one.shippedOn)}
                        </span>
                        {one.toTell === 0 ? null : (
                          <span className="fl-chip" data-tone="needs">
                            {one.toTell} to tell
                          </span>
                        )}
                      </>
                    ) : one.link === null ? (
                      one.about
                    ) : (
                      <span className="fl-chip">Linked: {one.link.title}</span>
                    )}
                  </span>
                </th>
                <td className="fl-num">
                  <b>{one.customers}</b>
                  {one.gained > 0 && one.gained < one.customers ? <em title="First asked in the last seven days">+{one.gained}</em> : null}
                  {one.unnamed > 0 ? <small>+{one.unnamed} no name</small> : null}
                </td>
                <td className="fl-num fl-roomy">{one.recent}</td>
                <td className="fl-num fl-wide">{one.last === null ? "Unknown" : dayWords(one.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="fl-foot">
        <span>
          {many(shown.total.requests, "request")} from {many(shown.total.customers, "customer")}. Each customer counts once per theme.
        </span>
        <Button look="quiet" disabled={working || list.length === 0} onClick={() => void out("copy")}>
          Copy as Markdown
        </Button>
        <Button look="quiet" disabled={working} onClick={() => void out("csv")}>
          Download CSV
        </Button>
      </div>
    </>
  );
}
