/** The list beside the page (`workstation.sidebars`): the inbox and what is to be done, then every note, with a search. */
import { Button, Loading, Problem, Screen, type WorkstationSidebarProps } from "@flow-state-dev/workstation/plugin-ui";
import { PAGE, places, useHub } from "./api";
import { Finder } from "./finder";
import "./knowledge-hub.css";

export default function MainList({ page, openPage }: WorkstationSidebarProps) {
  const { value: hub, failed, refresh } = useHub();
  const open = page?.key === PAGE ? (page.item ?? "inbox") : undefined;
  const go = (item: string) => openPage(PAGE, item);
  return (
    <Screen accent="teal" className="kh-side">
      <Button onClick={() => go("new")}>New note</Button>
      {failed === undefined ? null : <Problem onRetry={refresh}>{hub === undefined ? "This didn’t load." : "This may be out of date."}</Problem>}
      {hub === undefined ? (
        failed === undefined ? <Loading /> : null
      ) : (
        <>
          <ul>
            {places(hub).map((one) => (
              <li key={one.item}>
                <button type="button" aria-current={one.item === open ? "page" : undefined} onClick={() => go(one.item)}>
                  <span>{one.name}</span>
                  {one.count === 0 ? null : <small>{one.count}</small>}
                </button>
              </li>
            ))}
          </ul>
          <Finder hub={hub} open={open} onOpen={go} />
        </>
      )}
    </Screen>
  );
}
