import { driveFile, driveFolder, download, folderReader } from "./drive.js";
import { prepare } from "./assets.js";

const $ = selector => document.querySelector(selector);
const form = $("main form");
const link = $("#link");
const tools = $("#tools");
const folderDialog = $("#folder-dialog");
const folderLink = $("#folder-link");
const trust = $("#trust");
const scripts = $("#scripts");
const notice = $("#notice");
const params = new URLSearchParams(location.hash.slice(1));
const file = driveFile("https://drive.google.com/open?" + params);
let frame = $("iframe");
let source;
let read;

function promptForLink(message = "") {
  $("#status").hidden = true;
  form.hidden = false;
  $("#error").textContent = message;
  link.focus();
}

function navigate(query) {
  if (location.hash.slice(1) === query.toString()) location.reload();
  else location.hash = query;
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const selected = driveFile(link.value);
  if (!selected) return promptForLink("Paste a Google Drive file link, not a folder link.");
  navigate(selected);
});
window.addEventListener("hashchange", () => location.reload());
$("#reload").onclick = () => location.reload();
$("#folder").onclick = () => folderDialog.showModal();
folderDialog.querySelector("[value=cancel]").onclick = () => folderDialog.close();
folderLink.oninput = () => folderLink.setCustomValidity("");
folderDialog.querySelector("form").onsubmit = event => {
  const folder = driveFolder(folderLink.value);
  if (!folder) {
    event.preventDefault();
    folderLink.setCustomValidity("Enter a Google Drive folder link.");
    folderLink.reportValidity();
    return;
  }
  file.delete("folderkey");
  folder.forEach((value, key) => file.set(key, value));
  navigate(file);
};

function ask(dialog) {
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    dialog.onclose = () => resolve(dialog.returnValue === "run");
  });
}

scripts.onclick = async () => {
  if (scripts.getAttribute("aria-pressed") === "true") return location.reload();
  if (!await ask(trust)) return;
  try {
    await render(true);
  } catch {
    notice.hidden = false;
    notice.querySelector("summary").textContent = "Couldn’t start scripts. Refresh the preview and try again.";
  } finally {
    scripts.disabled = false;
    if (scripts.getAttribute("aria-pressed") === "false") scripts.textContent = "Run scripts…";
    scripts.focus();
  }
};

function showPaths(container, paths) {
  container.querySelector("ul").replaceChildren(...paths.map(path => {
    const item = document.createElement("li");
    item.textContent = path;
    return item;
  }));
}

function report(missing) {
  notice.hidden = !missing.length;
  if (!missing.length) return;
  notice.querySelector("summary").textContent = read
    ? "Some files couldn’t be loaded. Check the folder link, filenames and download access."
    : "This page uses relative paths. Choose Folder to link its Drive folder.";
  showPaths(notice, missing);
}

async function render(interactive) {
  scripts.disabled = true;
  scripts.textContent = "Loading…";
  const preview = await prepare(source, read, interactive, paths => {
    const warning = $("#scan-warning");
    showPaths(warning, paths);
    return ask(warning);
  });
  if (!preview) return;
  const { html, missing } = preview;
  report(missing);
  if (interactive) {
    const runner = frame.cloneNode(false);
    runner.removeAttribute("srcdoc");
    runner.setAttribute("sandbox", "allow-scripts");
    runner.src = "runner.html";
    const ready = event => {
      if (event.source !== runner.contentWindow || event.data !== "ready") return;
      window.removeEventListener("message", ready);
      clearTimeout(timeout);
      runner.contentWindow.postMessage('<!doctype html><base href="about:srcdoc">' + html, "*");
    };
    const timeout = setTimeout(() => {
      window.removeEventListener("message", ready);
      notice.hidden = false;
      notice.querySelector("summary").textContent = "Script sandbox unavailable. Return to static preview or update your browser.";
    }, 5000);
    window.addEventListener("message", ready);
    frame.replaceWith(runner);
    frame = runner;
  } else {
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' data: https:; img-src data: https:; font-src data: https:; media-src data:; base-uri about:; form-action 'none'"><base href="about:srcdoc">` + html;
  }
  scripts.disabled = false;
  scripts.textContent = interactive ? "Stop scripts" : "Run scripts…";
  scripts.setAttribute("aria-pressed", String(interactive));
  tools.hidden = false;
  $("main").hidden = true;
  frame.hidden = false;
}

if (!file) {
  promptForLink();
} else {
  link.value = "https://drive.google.com/open?" + file;
  try {
    const { name, html } = await download(file);
    document.title = name + " · HTML Driver";
    $("#filename").textContent = name;
    source = html;
    if (params.has("folder")) {
      read = folderReader(params);
      const url = new URL("https://drive.google.com/drive/folders/" + params.get("folder"));
      if (params.has("folderkey")) url.searchParams.set("resourcekey", params.get("folderkey"));
      folderLink.value = url.href;
      $("#status").textContent = "Loading referenced files from Drive…";
    }
    await render(false);
  } catch (error) {
    promptForLink(error.name === "Error" ? error.message :
      "Couldn’t download this file. Check your connection and open the file in Drive with the right account, then try again.");
  }
}
