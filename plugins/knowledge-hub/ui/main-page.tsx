/** The page (`workstation.pages`): the inbox, what is to be done, and each note. The list of notes is beside it. */
import { type ReactNode, useEffect, useMemo } from "react";
import { Button, Loading, Problem, SampleNote, Screen, Split, SplitToggle, useSplit, Welcome, type WorkstationPageProps } from "@flow-state-dev/workstation/plugin-ui";
import { type Hub, HubPage, PAGE, places, useActs, useHub, useHubPage, useKnowTeam } from "./api";
import { LibrarianChat } from "./chat";
import { Finder } from "./finder";
import { PluginIcon } from "./icon";
import { Aside, Inbox } from "./inbox";
import { MapView } from "./map";
import { More } from "./more";
import { Editor, NoteView } from "./note";
import { WorkList } from "./work";
import "./knowledge-hub.css";

export default function MainPage({ item = "inbox", openPage, openTask }: WorkstationPageProps) {
  const { value: hub, failed, answered, refresh } = useHub();
  const { act, busy, said, tell } = useActs(refresh);
  const split = useSplit(PAGE);
  useKnowTeam(hub?.team);
  const page = useMemo(() => (hub === undefined ? null : { hub, answered, act, busy, go: (to: string) => openPage(PAGE, to), tell: (words: string) => tell(words === "" ? undefined : { words, failed: true }) }), [hub, answered, act, busy, openPage, tell]);
  // What went wrong in one place says nothing about the next.
  useEffect(() => tell(undefined), [item, tell]);
  return (
    <Screen accent="teal" className="kh-page">
      {page === null ? (
        failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This didn’t load.</Problem>
      ) : (
        <HubPage.Provider value={page}>
          <Split
            split={split}
            label="Conversation"
            title={<strong>Librarian</strong>}
            back="Notes"
            side={
              <LibrarianChat
                beside={page.hub.notes.find((one) => one.id === item)?.title}
                onOpen={(id) => {
                  split.showMain();
                  page.go(id);
                }}
              />
            }
          >
            <div className="kh-top">
              <strong>{places(page.hub).find((one) => one.item === item)?.name ?? (item === "new" ? "New note" : "Notes")}</strong>
              <Tabs hub={page.hub} item={item} onOpen={page.go} />
              <SplitToggle split={split}>Librarian</SplitToggle>
            </div>
            {failed === undefined ? null : <Problem onRetry={refresh}>This may be out of date.</Problem>}
            {said === undefined ? null : <Problem onClose={() => tell(undefined)}>{said.words}</Problem>}
            {page.hub.sample ? (
              <SampleNote busy={busy} onRemove={() => void act("clearSample")}>
                A made-up week of planning a booking app. The first thing you keep takes its place.
              </SampleNote>
            ) : null}
            <Place item={item} openTask={openTask} refresh={refresh} />
          </Split>
        </HubPage.Provider>
      )}
    </Screen>
  );
}

function Place({ item, openTask, refresh }: Pick<WorkstationPageProps, "item" | "openTask"> & { refresh: () => void }): ReactNode {
  switch (item) {
    case "inbox":
      return <Home refresh={refresh} />;
    case "map":
      return <MapView refresh={refresh} />;
    case "work":
      return <WorkList openTask={openTask} refresh={refresh} />;
    case "aside":
      return <Aside />;
    case "more":
      return <More refresh={refresh} />;
    case "new":
      return <Editor />;
    case "notes":
      return <Notes />;
    default:
      return <NoteView key={item} id={item!} />;
  }
}
/** On a wide screen the list beside the page has them, so this is only for a narrow one. */
function Notes() {
  const { hub, go } = useHubPage();
  return (
    <>
      <Finder hub={hub} onOpen={go} />
      <Button onClick={() => go("new")}>New note</Button>
    </>
  );
}

function Home({ refresh }: { refresh: () => void }) {
  const { hub, answered, act, busy } = useHubPage();
  // What was read before the page opened may be from before the first thing was kept.
  const empty = answered && hub.waits + hub.aside.length + hub.notes.length + hub.desk.work.length === 0;
  return (
    <>
      <Inbox refresh={refresh} />
      {!empty ? null : (
        <Welcome
          icon={<PluginIcon size={56} />}
          title="What your team should know, in one place"
          actions={
            <Button disabled={busy} onClick={() => void act("loadSample")}>
              Show me a sample
            </Button>
          }
        >
          It fills as you work: the Librarian looks at finished conversations and tasks, and keeps what you will want again. Your team sees what it covers and asks when they need it. You can write something down yourself, too.
        </Welcome>
      )}
    </>
  );
}

/** Only where the list beside the page is folded away. */
function Tabs({ hub, item, onOpen }: { hub: Hub; item: string; onOpen: (item: string) => void }) {
  const [inbox, ...others] = places(hub);
  const known = [inbox!, { item: "notes", name: "Notes", count: hub.notes.length }, ...others];
  const at = known.some((one) => one.item === item) ? item : "notes";
  return (
    <nav className="kh-tabs" aria-label="Knowledge Hub">
      {known.map((one) => (
        <button key={one.item} type="button" aria-current={one.item === at ? "page" : undefined} onClick={() => onOpen(one.item)}>
          {one.name}
          {one.count === 0 ? null : <small>{one.count}</small>}
        </button>
      ))}
    </nav>
  );
}
