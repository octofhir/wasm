import {examples, read, snippet} from "./examples.js";

const el = id => document.getElementById(id);
const nav = document.querySelectorAll("nav a");
const drafts = new Map();
let mode, worker, ready = false, pending = null, timer;

el("theme").onclick = () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("octo-theme", root.dataset.theme); } catch {}
};

function status(text, level = "") {
  el("state").textContent = text;
  el("state").dataset.level = level;
}

function show(value) {
  const text = JSON.stringify(value, null, 2);
  const output = el("output");
  // Keep long outputs cheap to render and user data out of HTML.
  if (text.length > 50000) {
    output.textContent = text;
    return;
  }
  const nodes = document.createDocumentFragment();
  const tokens = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g;
  let index = 0;
  for (const match of text.matchAll(tokens)) {
    nodes.append(text.slice(index, match.index));
    index = match.index + match[0].length;
    const token = document.createElement("span");
    const type = text[index] === ":" ? "key" : match[0].startsWith('"') ? "string" : "value";
    token.className = "token-" + type;
    token.textContent = match[0];
    nodes.append(token);
  }
  nodes.append(text.slice(index));
  output.replaceChildren(nodes);
  output.scrollTop = 0;
}

function stop() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
  ready = false;
  pending = null;
  el("run").disabled = false;
}

function cancelPending() {
  if (!pending) return;
  // Only an executing worker has received input. During startup we can
  // replace the queued example without restarting the module download.
  if (ready) return stop();
  pending = null;
  el("run").disabled = false;
}

function startupFailed(message) {
  if (pending) fail(message, true);
  else stop(); // Leave an edited draft and its status intact.
}

function fail(message, restart = false) {
  if (restart) stop();
  if (ready) clearTimeout(timer);
  pending = null;
  el("output").textContent = message;
  status("Check the input or try again", "error");
  el("time").textContent = "";
  el("copy").disabled = true;
  el("run").disabled = false;
}

function send() {
  clearTimeout(timer);
  status("Running…");
  timer = setTimeout(() => fail("The example took longer than 10 seconds. Try a smaller input.", true), 10000);
  worker.postMessage(pending);
}

function run() {
  if (pending) return;
  el("output").replaceChildren();
  el("copy").disabled = true;
  el("time").textContent = "";
  try {
    pending = {mode, data: read(examples[mode].fields)};
    el("run").disabled = true;
    if (ready) return send();
    status("Loading the local engine…");
    if (worker) return;
    const active = new Worker(new URL("./worker.js", import.meta.url), {type:"module"});
    worker = active;
    timer = setTimeout(() => startupFailed("Loading timed out. Run again to retry."), 45000);
    active.onerror = () => {
      if (worker === active) startupFailed("Could not start the WebAssembly worker. Use a current browser and run again.");
    };
    active.onmessage = ({data}) => {
      if (worker !== active) return;
      if (data.ready) {
        clearTimeout(timer);
        ready = true;
        if (pending) send();
        return;
      }
      if (!ready && data.error) return startupFailed(data.error);
      if (!pending) return;
      if (data.error) return fail(data.error, data.restart);
      clearTimeout(timer);
      pending = null;
      show(data.result);
      el("run").disabled = false;
      el("copy").disabled = false;
      const invalid = mode === "validate" && !data.result.valid;
      const message = invalid ? "Validation issues" : mode === "validate" ? "Valid against R4 core" : "Completed locally";
      status(message, invalid ? "error" : "ok");
      el("time").textContent = data.elapsed.toFixed(1) + " ms";
    };
  } catch (error) {
    // Preserve an in-flight download on invalid input.
    fail(error.message, Boolean(pending));
  }
}

function updateCode() {
  try {
    el("code").textContent = snippet(mode, read(examples[mode].fields));
    el("copy-code").disabled = false;
  } catch {
    el("copy-code").disabled = true;
    el("code").textContent = "Fix the input to see the JavaScript example.";
  }
}

function editableJSON(value) {
  // Keep the first patient readable without scrolling past the name array.
  if (!Array.isArray(value) && value.name) {
    return Object.entries(value).map(([key,field]) => "  " + JSON.stringify(key) + ": " + JSON.stringify(field))
      .join(",\n").replace(/^/, "{\n").concat("\n}");
  }
  return JSON.stringify(value, null, 2);
}

function load(index, draft) {
  cancelPending();
  const example = examples[mode];
  const initial = example.samples[index][1];
  const fields = el("fields");
  fields.replaceChildren();
  el("sample").value = String(index);
  for (const field of example.fields) {
    const {id, label, type, rows} = field;
    const text = document.createElement("label");
    text.textContent = label;
    const input = document.createElement(rows ? "textarea" : "input");
    input.id = "field-" + id;
    input.spellcheck = false;
    input.autocapitalize = "off";
    input.autocomplete = "off";
    input.maxLength = rows ? 131072 : 4096;
    if (rows) input.rows = rows;
    if (type === "number") { input.type = "number"; input.step = "any"; }
    input.value = draft?.[id] ?? (type === "json" ? editableJSON(initial[id]) : initial[id]);
    text.append(input);
    fields.append(text);
  }
  el("run").disabled = false;
  el("reset").disabled = false;
  el("sample").disabled = false;
  updateCode();
  if (draft) {
    el("copy").disabled = true;
    el("output").replaceChildren();
    el("time").textContent = "";
    status("Draft restored. Run to see the result.");
  } else {
    drafts.delete(mode);
    run();
  }
}

function select() {
  const id = location.hash.slice(1);
  mode = Object.hasOwn(examples, id) ? id : "fhirpath";
  const example = examples[mode];
  for (const link of nav) {
    if (link.hash === "#" + mode) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  el("title").textContent = example.title;
  el("hint").textContent = example.hint;
  el("docs").href = example.docs;
  el("install").textContent = mode === "units" ? "Use the local engine from the playground build on GitHub" : "npm install @octofhir/wasm-r4";
  el("sample").replaceChildren(...example.samples.map(([label], i) => new Option(label, String(i))));
  const draft = drafts.get(mode);
  load(draft?.index ?? 0, draft?.values);
}

el("fields").oninput = () => {
  cancelPending();
  const values = Object.fromEntries(examples[mode].fields.map(({id}) => [id, el("field-" + id).value]));
  drafts.set(mode, {index: Number(el("sample").value), values});
  el("copy").disabled = true;
  el("output").replaceChildren();
  el("time").textContent = "";
  status("Input changed. Run to update the result.");
  updateCode();
};
el("fields").onkeydown = event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    run();
  }
};
el("sample").onchange = event => load(Number(event.target.value));
el("reset").onclick = () => load(Number(el("sample").value));
el("run").onclick = run;
for (const [button, block] of [["copy", "output"], ["copy-code", "code"]]) {
  const original = el(button).textContent;
  let timeout;
  el(button).onclick = async () => {
    try {
      await navigator.clipboard.writeText(el(block).textContent);
      el(button).textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(el(block));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      el(button).textContent = "Press Ctrl/⌘ + C";
    }
    clearTimeout(timeout);
    timeout = setTimeout(() => { el(button).textContent = original; }, 2000);
  };
}
window.addEventListener("hashchange", select);
select();
