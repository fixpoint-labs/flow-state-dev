/** The customers: who asked, for what, and which of them may be one and the same. */
import { useState } from "react";
import { copy, dayWords, many, useLog, usePage } from "./api";
import { CustomerNames, Doubles, Quote } from "./quote";
import type { CustomerPage } from "./rules";
import { Button, Loading, Problem } from "./shared/parts";

/** Rows drawn before the user asks for more. */
const PAGE = 100;

export function Customers() {
  const { shown, go } = useLog();
  const [search, setSearch] = useState("");
  const [room, setRoom] = useState(PAGE);
  const list = shown.customers.filter((one) => one.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (shown.customers.length === 0)
    return (
      <div className="fl-blank">
        <h2>No customers yet</h2>
        <p>Everyone whose request you accept is listed here, with all they asked for.</p>
      </div>
    );
  return (
    <>
      <Doubles />
      <div className="fl-tools">
        <input type="search" className="fl-field" placeholder="Find a customer" aria-label="Find a customer" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>
      {list.length === 0 ? (
        <p className="fl-none">No customer matches that.</p>
      ) : (
        <table className="fl-table">
          <thead>
            <tr>
              <th scope="col">Customer</th>
              <th scope="col" className="fl-num">
                Requests
              </th>
              <th scope="col" className="fl-num">
                Themes
              </th>
              <th scope="col" className="fl-num fl-wide">
                Last asked
              </th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, room).map((one) => (
              <tr key={one.id} onClick={() => go({ customer: one.id })}>
                <th scope="row">
                  <button type="button" className="fl-title" onClick={(event) => (event.stopPropagation(), go({ customer: one.id }))}>
                    {one.name}
                  </button>
                </th>
                <td className="fl-num">
                  <b>{one.requests}</b>
                </td>
                <td className="fl-num">{one.themes}</td>
                <td className="fl-num fl-wide">{one.last === null ? "Unknown" : dayWords(one.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.length > room ? <Button onClick={() => setRoom(room + PAGE)}>Show more</Button> : null}
    </>
  );
}

export function CustomerPageView({ id }: { id: string }) {
  const { page, failed, refresh } = usePage<CustomerPage>("customer", id);
  const { shown, act, busy, go, notice } = useLog();
  const [open, setOpen] = useState<"rename" | "same">();
  const [name, setName] = useState("");
  if (page === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This customer didn’t load.</Problem>;
  if (page === null) return <p className="fl-none">This customer isn’t here any more.</p>;
  const themes = [...new Map(page.requests.flatMap((one) => (one.theme === null ? [] : [[one.theme.id, one.theme] as const]))).values()];
  const others = shown.customers.filter((one) => one.id !== page.id);
  const brief = () => [`## ${page.name}`, ...themes.map((theme) => `**${theme.title}**\n${page.requests.filter((one) => one.theme?.id === theme.id).map((one) => `- "${one.quote}" ${dayWords(one.date)}`).join("\n")}`)].join("\n\n");
  return (
    <article className="fl-page">
      <CustomerNames />
      <header className="fl-page-head">
        <div>
          <h2>{page.name}</h2>
          <p className="fl-facts">
            {many(page.requests.length, "request")} in {many(themes.length, "theme")}
          </p>
          {page.people.length === 0 ? null : <p>{page.people.map((who) => [who.name, who.email].filter(Boolean).join(", ")).join(" · ")}</p>}
        </div>
        <div className="fl-group-acts">
          <Button onClick={() => void copy(brief()).then((held) => notice(held ? "Copied." : "The browser didn’t allow copying."))}>Copy</Button>
        </div>
      </header>
      {themes.map((theme) => (
        <section key={theme.id} className="fl-who" aria-label={theme.title}>
          <h4>
            <button type="button" className="fl-title" onClick={() => go({ theme: theme.id })}>
              {theme.title}
            </button>
          </h4>
          <ul>
            {page.requests
              .filter((one) => one.theme?.id === theme.id)
              .map((one) => (
                <Quote key={one.id} one={one} heading={false} />
              ))}
          </ul>
        </section>
      ))}
      {page.merged.length === 0 ? null : (
        <section aria-label="Also counted here">
          <h3 className="fl-heading">Also counted here</h3>
          <ul className="fl-lines">
            {page.merged.map((one) => (
              <li key={one.id}>
                <span>{one.name}</span>
                <Button look="quiet" disabled={busy} aria-label={`Split ${one.name} off`} onClick={() => void act({ do: "splitCustomer", id: one.id }, `${one.name} counts by itself again.`)}>
                  Split off
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <footer className="fl-manage">
        <Button
          look="quiet"
          aria-expanded={open === "rename"}
          onClick={() => {
            setName(page.name);
            setOpen(open === "rename" ? undefined : "rename");
          }}
        >
          Rename
        </Button>
        {others.length === 0 ? null : (
          <Button look="quiet" aria-expanded={open === "same"} onClick={() => setOpen(open === "same" ? undefined : "same")}>
            Same as another
          </Button>
        )}
      </footer>
      {open === "rename" ? (
        <form
          className="fl-panel fl-inline"
          onSubmit={(event) => {
            event.preventDefault();
            void act({ do: "renameCustomer", id: page.id, name }, "Renamed.").then((held) => held && setOpen(undefined));
          }}
        >
          <input className="fl-field" aria-label="Name" value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
          <Button type="submit" look="primary" disabled={busy || name.trim() === ""}>
            Save
          </Button>
        </form>
      ) : null}
      {open === "same" ? (
        <div className="fl-panel">
          <p>{page.name} is then counted as that customer. You can split it off again.</p>
          <select
            className="fl-select"
            aria-label="Same as"
            disabled={busy}
            value=""
            onChange={(event) => {
              const into = others.find((one) => one.id === event.target.value)!;
              void act({ do: "mergeCustomer", id: page.id, into: into.id }, `${page.name} now counts as ${into.name}.`).then((held) => held && setOpen(undefined));
            }}
          >
            <option value="" disabled>
              Pick a customer
            </option>
            {[...others].sort((a, b) => a.name.localeCompare(b.name)).map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </article>
  );
}
