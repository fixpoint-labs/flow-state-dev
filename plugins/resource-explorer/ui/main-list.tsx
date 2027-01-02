/** The list beside the page (`workstation.sidebars`): every resource by name, yours and your organization's. What it opens is on the page. */
import { useState } from "react";
import { Button, Problem, Screen } from "@flow-state-dev/workstation/plugin-ui";
import { useStored } from "./api";
import { addressOf, byName, isOfKind, LEFT_BEHIND, matches, nameOf, PAGE, readAddress, type Kind, type Resource } from "./model";
import { ClosedNote } from "./closed-note";
import { Waiting } from "./waiting";
import "./resource-explorer.css";

export default function MainList({ page, openPage }: { page?: { key: string; item?: string }; openPage: (key: string, item?: string) => void }) {
  const { value, failure, refresh } = useStored();
  const [search, setSearch] = useState("");
  const [empties, setEmpties] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const item = page?.key === PAGE ? page.item : undefined;
  const at = readAddress(item);

  if (failure?.closed !== undefined) return <Screen accent="slate" className="rx-side"><ClosedNote closed={failure.closed} short /></Screen>;
  if (value === undefined) return <Screen accent="slate" className="rx-side">{failure === undefined ? <Waiting label="Counting what is stored" /> : <Problem onRetry={() => void refresh()}>This didn’t load. {failure.words}</Problem>}</Screen>;

  const searching = search.trim() !== "";
  const isOpen = (one: Resource) => one.flow === at?.flow && one.ref === at.ref;
  const found = value.resources.filter((one) => matches(one, search) && isOfKind(one, kind));
  // The open one is always there to see. A search looks through the empty ones too.
  const shown = found.filter((one) => empties || searching || one.recordCount > 0 || one.projected === true || isOpen(one)).sort(byName);
  const hidden = found.length - shown.length;
  return (
    <Screen accent="slate" className="rx-side">
      {failure === undefined ? null : <Problem onRetry={() => void refresh()}>This may be out of date.</Problem>}
      <input type="search" className="rx-field-input" aria-label="Search resources" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
      {value.resources.some((one) => one.userVisible !== undefined) ? (
        <select className="rx-field-input" aria-label="Which resources" value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
          <option value="all">All resources</option>
          <option value="internal">Internal</option>
          <option value="visible">Visible to users</option>
        </select>
      ) : null}
      <ul>
        <li>
          <button type="button" aria-current={page?.key === PAGE && item === undefined ? "page" : undefined} onClick={() => openPage(PAGE)}>
            <span>Overview</span>
          </button>
        </li>
      </ul>
      {(["user", "org"] as const).map((scope) => {
        const inScope = shown.filter((one) => one.scope === scope);
        const title = scope === "user" ? "Yours" : "Your organization";
        return inScope.length === 0 ? null : (
          <section key={scope} aria-label={title}>
            <h3>{title}</h3>
            <ul>
              {inScope.map((one) => (
                <li key={`${one.flow}/${one.ref}`}>
                  <button type="button" title={one.key} aria-current={isOpen(one) ? "page" : undefined} data-empty={one.recordCount === 0 || undefined} onClick={() => openPage(PAGE, addressOf(one))}>
                    <span>
                      {nameOf(one.key)}
                      {one.isolated ? <em> {one.flow}</em> : null}
                    </span>
                    <small>{one.projected ? "" : one.recordCount.toLocaleString("en-US")}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {value.undeclaredCount === 0 || searching || kind !== "all" ? null : (
        <section aria-label="Left behind">
          <h3>Left behind</h3>
          <ul>
            <li>
              <button type="button" aria-current={item === LEFT_BEHIND ? "page" : undefined} onClick={() => openPage(PAGE, LEFT_BEHIND)}>
                <span>No longer used</span>
                <small>{value.undeclaredCount.toLocaleString("en-US")}</small>
              </button>
            </li>
          </ul>
        </section>
      )}
      {(searching || kind !== "all") && shown.length === 0 ? <p className="rx-quiet" role="status">Nothing here matches.</p> : null}
      {hidden === 0 && !empties ? null : searching ? null : (
        <Button look="quiet" aria-pressed={empties} onClick={() => setEmpties(!empties)}>
          {empties ? "Hide empty ones" : `Show ${hidden} empty`}
        </Button>
      )}
    </Screen>
  );
}
