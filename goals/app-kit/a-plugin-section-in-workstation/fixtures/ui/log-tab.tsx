/** The panel-log plugin's tab: names the teammate whose panel it is in, and opens the plugin's sheet. */
export default function LogTab({ workerId, openSheet }: { workerId: string; sessionId: string; openSheet: (key: string) => void }) {
  return (
    <div>
      <p>{`Log for ${workerId}`}</p>
      <button type="button" onClick={() => openSheet("panel-log/log")}>
        Open the log
      </button>
    </div>
  );
}
