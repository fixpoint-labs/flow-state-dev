// The page the window shows while Teammates starts, and after it stops: why, its last lines, and a way back.
const shell = window.teammatesShell;

function show(state) {
  const failed = state.status === "failed";
  document.getElementById("starting").hidden = failed;
  document.getElementById("failed").hidden = !failed;
  document.getElementById("failed-actions").hidden = !failed;
  const log = document.getElementById("log");
  log.hidden = !failed || !state.log;
  if (failed) {
    document.getElementById("message").textContent = state.message;
    log.textContent = state.log;
    log.scrollTop = log.scrollHeight;
  }
}

document.getElementById("retry").addEventListener("click", () => {
  show({ status: "starting" });
  void shell.retry();
});
document.getElementById("logs").addEventListener("click", () => void shell.showLogs());
document.getElementById("folder").addEventListener("click", () => void shell.openFolder());
shell.onState(show);
void shell.status().then(({ state }) => show(state));
