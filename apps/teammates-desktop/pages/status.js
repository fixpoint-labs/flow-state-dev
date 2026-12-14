// The page the window shows whenever Teammates' own page isn't loaded: starting, restarting, stopped.
const shell = window.teammatesShell;
const $ = (id) => document.getElementById(id);

function show({ server, folder }) {
  const stopped = server.status === "stopped";
  $("title").textContent = { starting: "Starting Teammates…", restarting: "Restarting Teammates…", stopping: "Stopping Teammates…", ready: "Opening Teammates…", stopped: "Teammates stopped" }[server.status];
  $("detail").textContent = stopped ? `It exited${server.code === null ? "" : ` with code ${server.code}`}. ${folder ?? ""}` : folder ?? "";
  $("log").hidden = !stopped || server.log === "";
  $("log").textContent = stopped ? server.log : "";
  $("actions").hidden = !stopped;
}

$("again").addEventListener("click", () => shell.startAgain());
$("logs").addEventListener("click", () => shell.showLogs());
$("folder").addEventListener("click", () => shell.openFolder());
shell.onState(show);
shell.current().then(show);
