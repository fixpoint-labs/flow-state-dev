// The first run's window: the model key and working folder (step 1), then the coding agents (step 2).
// Every change goes to the main process through window.teammatesShell (the app's preload), which
// writes the app folder with Teammates' own functions.
const shell = window.teammatesShell;
const form = document.getElementById("setup-form");
const step2 = document.getElementById("step-2");
const label1 = document.getElementById("step-1-label");
const label2 = document.getElementById("step-2-label");
const workdirOut = document.getElementById("workdir");
const clearButton = document.getElementById("clear");
const problem = document.getElementById("problem");
const problem2 = document.getElementById("problem-2");
const agentsList = document.getElementById("agents");
const problemsList = document.getElementById("problems");
const checking = document.getElementById("checking");
const openButton = document.getElementById("open");
let workdir;

function say(element, text) {
  element.textContent = text ?? "";
  element.hidden = !text;
}

function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === false || value === undefined) continue;
    if (name === "class") node.className = value;
    else node.setAttribute(name, value === true ? "" : value);
  }
  for (const child of children) if (child !== undefined && child !== null) node.append(child);
  return node;
}

function setWorkdir(path) {
  workdir = path;
  workdirOut.textContent = path ?? "None chosen";
  workdirOut.classList.toggle("set", path !== undefined);
  workdirOut.title = path ?? "";
  clearButton.hidden = path === undefined;
}

function showStep(two) {
  form.hidden = two;
  step2.hidden = !two;
  const [current, other] = two ? [label2, label1] : [label1, label2];
  current.setAttribute("aria-current", "step");
  other.removeAttribute("aria-current");
  label1.classList.toggle("done", two);
}

async function load() {
  const [choices, status] = await Promise.all([shell.choices(), shell.status()]);
  for (const key of choices.keys) form.elements.key.append(el("option", { value: key.name }, `${key.label} (${key.name})`));
  document.getElementById("app-dir").textContent = status.appDir;
  form.elements.value.focus();
}

document.getElementById("choose").addEventListener("click", async () => {
  const picked = await shell.chooseFolder();
  if (picked !== undefined) setWorkdir(picked);
});
clearButton.addEventListener("click", () => setWorkdir(undefined));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("continue");
  button.disabled = true;
  say(problem, "");
  const value = form.elements.value.value.trim();
  const answers = {
    ...(value === "" ? {} : { key: { name: form.elements.key.value, value } }),
    ...(workdir === undefined ? {} : { workdir }),
  };
  const result = await shell.apply(answers);
  button.disabled = false;
  if (!result.ok) return say(problem, result.message);
  showStep(true);
  await check();
});

async function check() {
  checking.hidden = false;
  openButton.disabled = true;
  say(problem2, "");
  const result = await shell.check();
  checking.hidden = true;
  if (result.error) {
    say(problem2, result.error);
    openButton.disabled = false;
    return;
  }
  const picked = agentsList.querySelector("input:checked")?.value;
  const chosen = picked ?? result.agents.find((a) => a.id === result.harness && a.ready)?.id ?? result.agents.find((a) => a.ready)?.id ?? result.harness ?? result.agents[0]?.id;
  agentsList.replaceChildren(
    ...result.agents.map((agent) =>
      el(
        "li",
        {},
        el(
          "label",
          {},
          el("input", { type: "radio", name: "harness", value: agent.id, checked: agent.id === chosen }),
          el("span", { class: "name" }, agent.label),
          el("span", { class: `pill ${agent.ready ? "ready" : "not-ready"}` }, agent.ready ? "Ready" : "Not signed in"),
          el("span", { class: "detail" }, agent.detail),
          agent.ready || !agent.fix ? undefined : el("span", { class: "fix" }, agent.fix),
        ),
      ),
    ),
  );
  problemsList.replaceChildren(...result.problems.map((p) => el("li", {}, el("b", {}, `${p.name}: `), p.detail, p.fix ? el("div", {}, p.fix) : undefined)));
  openButton.disabled = false;
}

document.getElementById("recheck").addEventListener("click", () => void check());
document.getElementById("back").addEventListener("click", () => showStep(false));
openButton.addEventListener("click", async () => {
  const harness = agentsList.querySelector("input:checked")?.value;
  if (harness === undefined) return say(problem2, "Pick the coding agent the team codes with.");
  openButton.disabled = true;
  const result = await shell.finish(harness);
  if (!result.ok) {
    openButton.disabled = false;
    say(problem2, result.message);
  }
});

void load();
