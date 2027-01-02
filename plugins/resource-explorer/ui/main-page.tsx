/** The page (`workstation.pages`): an overview of everything stored, or one resource with its records. Workstation draws the bar above it. */
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { Button, Problem, Screen, type WorkstationLinks } from "@flow-state-dev/workstation/plugin-ui";
import { MOST, resourceAt, useRecord, useRecords, useStorage, useStored, useText } from "./api";
import { JsonTree } from "./json-tree";
import { addressOf, byName, countText, LEFT_BEHIND, nameOf, PAGE, readAddress, recordName, sizeText, type OpenRecord, type Resource } from "./model";
import { ClosedNote } from "./closed-note";
import { Waiting } from "./waiting";
import "./resource-explorer.css";

type Stored = NonNullable<ReturnType<typeof useStored>["value"]>;

export default function MainPage({ item, openPage }: WorkstationLinks & { item?: string }) {
  const { value, failure, busy, refresh } = useStored();
  const open = (next?: string) => openPage(PAGE, next);
  const address = readAddress(item);
  const resource = value === undefined || address === undefined ? undefined : resourceAt(value.resources, address);

  if (failure?.closed !== undefined) return <Screen accent="slate" className="rx-page"><ClosedNote closed={failure.closed} onRetry={() => void refresh()} /></Screen>;
  return (
    <Screen accent="slate" className="rx-page">
      {failure === undefined ? null : <Problem onRetry={() => void refresh()}>{value === undefined ? `This didn’t load. ${failure.words}` : `This may be out of date. ${failure.words}`}</Problem>}
      {value === undefined ? (
        failure === undefined ? <Waiting label="Counting what is stored" /> : null
      ) : item === LEFT_BEHIND ? (
        <LeftBehind stored={value} onBack={() => open()} />
      ) : address === undefined ? (
        <Overview stored={value} busy={busy} onRefresh={() => void refresh()} onOpen={open} />
      ) : resource === undefined ? (
        <>
          <Back onBack={() => open()} />
          <Problem>That resource isn’t here any more. The plugin that kept it may be off or removed.</Problem>
        </>
      ) : (
        <OneResource key={addressOf(resource)} resource={resource} recordKey={address.key} onOpen={open} />
      )}
    </Screen>
  );
}

function Back({ onBack }: { onBack: () => void }) {
  return (
    <div>
      <Button look="quiet" className="rx-back" onClick={onBack}>
        ‹ Overview
      </Button>
    </div>
  );
}

const whose = (scope: "user" | "org") => (scope === "user" ? "Yours" : "Your organization’s");

/** Quiet, because most are. The DevTool says it in the same words. */
const Internal = ({ resource }: { resource: Resource }) => (resource.userVisible === false ? <span title="userVisible isn’t set, so an app doesn’t offer this to users to mention"> · internal</span> : null);

function Overview({ stored, busy, onRefresh, onOpen }: { stored: Stored; busy: boolean; onRefresh: () => void; onOpen: (item?: string) => void }) {
  const { value: storage } = useStorage();
  const held = stored.resources.filter((one) => one.recordCount > 0);
  const bySize = [...held].sort((a, b) => b.bytes - a.bytes || byName(a, b));
  const records = held.reduce((sum, one) => sum + one.recordCount, 0);
  const most = bySize[0]?.bytes ?? 1;
  return (
    <>
      <header className="rx-head">
        <div>
          <h2>
            {countText(records, "record")} in {countText(held.length, "resource")}
          </h2>
          <p className="rx-quiet">
            Everything your teammates and plugins keep for you and your organization. Conversations aren’t included.
            {storage ? (
              <>
                {" "}
                The whole database is {sizeText(storage.bytes)}
                {storage.location === undefined ? "." : <>, at <code>{storage.location}</code>.</>}
              </>
            ) : null}
          </p>
        </div>
        <Button onClick={onRefresh} disabled={busy}>
          Refresh
        </Button>
      </header>
      {held.length === 0 ? (
        <p className="rx-quiet">Nothing is stored yet. Give a teammate a task, then look again.</p>
      ) : (
        <table className="rx-table">
          <thead>
            <tr>
              <th scope="col">Resource</th>
              <th scope="col" className="rx-only-wide">Whose</th>
              <th scope="col" className="rx-num">Records</th>
              <th scope="col" className="rx-num">Size</th>
            </tr>
          </thead>
          <tbody>
            {bySize.map((one) => (
              <tr key={addressOf(one)} onClick={() => onOpen(addressOf(one))}>
                <td>
                  <button
                    type="button"
                    className="rx-link"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpen(addressOf(one));
                    }}
                  >
                    {nameOf(one.key)}
                  </button>
                  <small>
                    {one.isolated ? ` · ${one.flow}’s own copy` : null}
                    <Internal resource={one} />
                  </small>
                </td>
                <td className="rx-only-wide">{one.scope === "user" ? "Yours" : "Organization"}</td>
                <td className="rx-num">{one.recordCount.toLocaleString("en-US")}</td>
                <td className="rx-num rx-size">
                  <i aria-hidden="true"><b style={{ width: `${Math.max(2, (one.bytes / most) * 100)}%` }} /></i>
                  <span>{sizeText(one.bytes)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {stored.undeclaredCount === 0 ? null : (
        <p className="rx-quiet">
          {countText(stored.undeclaredCount, "record is", "records are")} left behind by something no longer installed.{" "}
          <button type="button" className="rx-link" onClick={() => onOpen(LEFT_BEHIND)}>
            See them
          </button>
        </p>
      )}
    </>
  );
}

function LeftBehind({ stored, onBack }: { stored: Stored; onBack: () => void }) {
  return (
    <>
      <Back onBack={onBack} />
      <header className="rx-head">
        <div>
          <h2>Left behind</h2>
          <p className="rx-quiet">
            Nothing running uses these records. A removed plugin leaves them, and finds them again if you add it back. You see names and sizes only: with the plugin gone, nothing says
            which parts are secret.
          </p>
        </div>
      </header>
      <table className="rx-table">
        <thead>
          <tr>
            <th scope="col">Record</th>
            <th scope="col">Whose</th>
            <th scope="col" className="rx-num">Size</th>
          </tr>
        </thead>
        <tbody>
          {stored.undeclared.map((one) => (
            <tr key={`${one.scope}/${one.storageKey}`} data-still>
              <td>
                <code>{one.storageKey}</code>
              </td>
              <td>{one.scope === "user" ? "Yours" : "Organization"}</td>
              <td className="rx-num">{sizeText(one.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stored.undeclared.length === stored.undeclaredCount ? null : (
        <p className="rx-quiet">
          The first {stored.undeclared.length.toLocaleString("en-US")} of {stored.undeclaredCount.toLocaleString("en-US")}.
        </p>
      )}
    </>
  );
}

function OneResource({ resource, recordKey, onOpen }: { resource: Resource; recordKey?: string; onOpen: (item?: string) => void }) {
  const others = resource.declaredBy.length;
  return (
    <>
      <Back onBack={() => onOpen()} />
      <header className="rx-head">
        <div>
          <h2 className="rx-mono">{nameOf(resource.key)}</h2>
          <p className="rx-quiet">
            {whose(resource.scope)}
            {resource.projected ? null : ` · ${countText(resource.recordCount, "record")} · ${sizeText(resource.bytes)}`}
            {resource.isCollection ? <> · kept as <code>{resource.key}</code></> : null}
            <Internal resource={resource} />
          </p>
          <p className="rx-quiet">
            {resource.isolated ? `Only ${resource.flow} uses this copy.` : `Used by ${resource.declaredBy.slice(0, 6).join(", ")}${others > 6 ? ` and ${others - 6} more` : ""}.`}
          </p>
        </div>
      </header>
      {resource.secret.length === 0 ? null : (
        <div className="wsp-note">
          <span>
            Marked secret, so never shown here: <strong>{resource.secret.join(", ")}</strong>.
          </span>
        </div>
      )}
      {resource.projected ? (
        <p className="rx-quiet">These records live in the app’s own store, so there is nothing to list here.</p>
      ) : resource.recordCount === 0 && recordKey === undefined ? (
        <p className="rx-quiet">Nothing is stored here yet.</p>
      ) : (
        <Records resource={resource} recordKey={resource.isCollection ? recordKey : resource.key} onOpen={onOpen} />
      )}
    </>
  );
}

const FIRST = 50;

function Records({ resource, recordKey, onOpen }: { resource: Resource; recordKey?: string; onOpen: (item?: string) => void }) {
  if (!resource.isCollection) return <OneRecord key={recordKey} resource={resource} recordKey={resource.key} />;
  return (
    <div className="rx-panes" data-record={recordKey !== undefined || undefined}>
      <RecordList resource={resource} recordKey={recordKey} onOpen={onOpen} />
      <div className="rx-pane">
        {recordKey === undefined ? (
          <p className="rx-quiet rx-pick">Pick a record to see what it holds.</p>
        ) : (
          <OneRecord key={recordKey} resource={resource} recordKey={recordKey} onBack={() => onOpen(addressOf(resource))} />
        )}
      </div>
    </div>
  );
}

function RecordList({ resource, recordKey, onOpen }: { resource: Resource; recordKey?: string; onOpen: (item?: string) => void }) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(FIRST);
  const wanted = useDeferredValue(search.trim());
  const { value, failure, busy, refresh } = useRecords(resource, wanted, limit);
  // The count above came from a newer read, or the user wants more: read the list again.
  const seen = useRef(`${resource.recordCount} ${resource.bytes} ${limit}`);
  const now = `${resource.recordCount} ${resource.bytes} ${limit}`;
  useEffect(() => {
    if (seen.current === now) return;
    seen.current = now;
    void refresh();
  }, [now, refresh]);
  return (
    <div className="rx-records">
      <input
        type="search"
        className="rx-field-input"
        aria-label="Search records by name"
        placeholder="Search by name"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setLimit(FIRST);
        }}
      />
      {failure === undefined ? null : <Problem onRetry={() => void refresh()}>{failure.words}</Problem>}
      {value === undefined ? (
        failure === undefined ? <Waiting label="Reading the names" /> : null
      ) : value.records.length === 0 ? (
        <p className="rx-quiet" role="status">{wanted === "" ? "Nothing is stored here yet." : "No record’s name matches."}</p>
      ) : (
        <ul>
          {value.records.map((record) => (
            <li key={record.storageKey}>
              <button type="button" title={record.storageKey} aria-current={record.storageKey === recordKey ? "true" : undefined} onClick={() => onOpen(addressOf(resource, record.storageKey))}>
                <strong>{recordName(resource, record.storageKey)}</strong>
                <small>{sizeText(record.bytes)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {value?.more !== true ? null : limit < MOST ? (
        <Button disabled={busy} onClick={() => setLimit(Math.min(MOST, limit * 3))}>
          Show more
        </Button>
      ) : (
        <p className="rx-quiet">These are the first {MOST}. Search to find the rest.</p>
      )}
    </div>
  );
}

function OneRecord({ resource, recordKey, onBack }: { resource: Resource; recordKey: string; onBack?: () => void }) {
  const { value: record, failure, refresh } = useRecord(resource, recordKey);
  const [picked, setPicked] = useState<"data" | "text">();
  const back = onBack === undefined ? null : (
    <Button look="quiet" className="rx-back rx-only-narrow" onClick={onBack}>
      ‹ All records
    </Button>
  );
  if (record === undefined) return <>{back}{failure === undefined ? <Waiting label="Opening the record" /> : <Problem onRetry={() => void refresh()}>{failure.words}</Problem>}</>;
  if (record === null) return <>{back}<p className="rx-quiet" role="status">{resource.isCollection ? "This record isn’t stored any more." : "Nothing is stored here yet."}</p></>;
  const both = record.state !== null && record.hasContent;
  const view = picked ?? (record.state === null ? "text" : "data");
  return (
    <article className="rx-record" aria-label={recordName(resource, recordKey)}>
      {back}
      {failure === undefined ? null : <Problem onRetry={() => void refresh()}>This may be out of date. {failure.words}</Problem>}
      <header>
        {resource.isCollection ? <h3 className="rx-mono">{recordName(resource, recordKey)}</h3> : null}
        {both ? (
          <div className="rx-switch" role="group" aria-label="What to show">
            <button type="button" aria-pressed={view === "data"} onClick={() => setPicked("data")}>Data</button>
            <button type="button" aria-pressed={view === "text"} onClick={() => setPicked("text")}>Text · {sizeText(record.contentByteLength ?? 0)}</button>
          </div>
        ) : null}
      </header>
      {view === "text" ? <Text resource={resource} record={record} /> : <Data record={record} />}
    </article>
  );
}

function Data({ record }: { record: OpenRecord }) {
  if (record.state === null || Object.keys(record.state).length === 0) return <p className="rx-quiet">This record has no fields to show.</p>;
  return (
    <>
      <JsonTree value={record.state} />
      <Copy text={() => JSON.stringify(record.state, null, 2)} label="Copy as JSON" />
    </>
  );
}

/** More than this is slow to draw at once. */
const LONG_TEXT = 100_000;

function Text({ resource, record }: { resource: Resource; record: OpenRecord }) {
  const { value, failure, refresh } = useText(resource, record);
  const [whole, setWhole] = useState(false);
  if (value === undefined) return failure === undefined ? <Waiting label="Reading the text" /> : <Problem onRetry={() => void refresh()}>{failure.words}</Problem>;
  const cut = value.length > LONG_TEXT && !whole;
  return (
    <>
      <pre className="rx-text" tabIndex={0} aria-label="The record’s text">{cut ? value.slice(0, LONG_TEXT) : value}</pre>
      {cut ? <Button onClick={() => setWhole(true)}>Show all {value.length.toLocaleString("en-US")} characters</Button> : null}
      <Copy text={() => value} label="Copy text" />
    </>
  );
}

function Copy({ text, label }: { text: () => string; label: string }) {
  const [said, setSaid] = useState<string>();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setSaid("Copied");
    } catch {
      setSaid("The browser didn’t allow copying. Select the text instead.");
    }
  };
  useEffect(() => {
    if (said === undefined) return;
    const timer = setTimeout(() => setSaid(undefined), 3_000);
    return () => clearTimeout(timer);
  }, [said]);
  return (
    <div className="rx-copy">
      <Button onClick={() => void copy()}>{label}</Button>
      <span role="status" className="rx-quiet">{said ?? ""}</span>
    </div>
  );
}
