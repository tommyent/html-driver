import { driveFile, driveFolder } from "./drive.js";

const api = globalThis.browser ?? chrome;

function selectedFile() {
  const ids = new Set();
  for (const row of document.querySelectorAll('[aria-selected="true"]')) {
    const file = row.closest("[data-id]") ?? row.querySelector("[data-id]");
    if (file) ids.add(file.dataset.id);
  }
  if (ids.size === 1) return [...ids][0];
}

async function preview(tab) {
  let file = driveFile(tab.pendingUrl ?? tab.url);
  if (!file && tab.url?.startsWith("https://drive.google.com/drive/")) {
    try {
      const [selection] = await api.scripting.executeScript({
        target: { tabId: tab.id }, func: selectedFile
      });
      file = driveFile(tab.url, selection.result);
      if (file) driveFolder(tab.url)?.forEach((value, key) => file.set(key, value));
    } catch {
      // The link form also works if the tab closes or injection is unavailable.
    }
  }
  const url = new URL(api.runtime.getURL("viewer.html"));
  if (file) url.hash = file;
  await api.tabs.create({ url: url.href });
}

api.action.onClicked.addListener(preview);
