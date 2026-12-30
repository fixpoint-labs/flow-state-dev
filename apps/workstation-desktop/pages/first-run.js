// The first run: the folder, then trust's one question as `flow-state init` puts it.
const shell = window.workstationShell;
const $ = (id) => document.getElementById(id);

function show({ step }) {
  for (const name of ["folder", "working", "trust", "failed"]) $(`${name}-step`).hidden = step.step !== name;
  $("folder").textContent = step.folder;
  $("working-folder").textContent = step.folder;
  if (step.step === "trust") {
    $("said").textContent = step.said.join("\n");
    $("said").hidden = step.said.length === 0;
    $("question").textContent = step.question.replace(/\s*\[y\/N\]\s*$/, "");
  }
  if (step.step === "failed") $("failed-log").textContent = step.log;
}

$("choose").addEventListener("click", () => shell.chooseFolder());
$("choose-again").addEventListener("click", () => shell.chooseFolder());
$("use").addEventListener("click", () => shell.useFolder());
$("retry").addEventListener("click", () => shell.useFolder());
$("trust").addEventListener("click", () => shell.answerTrust(true));
$("distrust").addEventListener("click", () => shell.answerTrust(false));
shell.onState(show);
shell.current().then(show);
