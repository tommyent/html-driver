import { driveFile, download } from "./drive.js";

const form = document.querySelector("form");
const link = document.querySelector("#link");
const frame = document.querySelector("iframe");

function promptForLink(message = "") {
  document.querySelector("#status").hidden = true;
  form.hidden = false;
  document.querySelector("#error").textContent = message;
  link.focus();
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const file = driveFile(link.value);
  if (!file) return promptForLink("Paste a Google Drive file link, not a folder link.");
  if (location.hash.slice(1) === file.toString()) location.reload();
  else location.hash = file;
});
window.addEventListener("hashchange", () => location.reload());
document.querySelector("#reload").addEventListener("click", () => location.reload());

const file = driveFile("https://drive.google.com/open?" + location.hash.slice(1));
if (!file) {
  promptForLink();
} else {
  link.value = "https://drive.google.com/open?" + file;
  try {
    const { name, html } = await download(file);
    document.title = name + " · HTML Driver";
    document.querySelector("#filename").textContent = name;
    document.querySelector("#tools").hidden = false;
    document.querySelector("main").hidden = true;
    // Apply the preview policy before the browser parses any file content.
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' https:; img-src data: https:; font-src data: https:; media-src data:; base-uri 'none'; form-action 'none'">` + html;
    frame.hidden = false;
  } catch (error) {
    promptForLink(error.name === "Error" ? error.message :
      "Couldn’t download this file. Check your connection and open the file in Drive with the right account, then try again.");
  }
}
