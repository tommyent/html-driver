const valid = value => /^[\w-]+$/.test(value ?? "");

export function driveFile(link, selectedId) {
  if (!URL.canParse(link)) return;
  const { origin, pathname, searchParams } = new URL(link);
  if (origin !== "https://drive.google.com") return;

  const match = pathname.match(/^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/);
  const id = match?.[1] ?? (/^\/(open|uc)$/.test(pathname) ? searchParams.get("id") : selectedId);
  if (!valid(id)) return;

  const params = new URLSearchParams({ id });
  const account = pathname.match(/\/u\/(\d+)\//)?.[1] ?? searchParams.get("authuser");
  if (/^\d+$/.test(account)) params.set("authuser", account);
  const key = searchParams.get("resourcekey");
  if (!selectedId && valid(key)) params.set("resourcekey", key);
  return params;
}

export function attachmentName(header = "") {
  if (!/^attachment\s*;/i.test(header)) return;
  const encoded = header.match(/;\s*filename\*=UTF-8'[^']*'([^;]+)/i);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // Fall back to the plain filename.
    }
  }
  const plain = header.match(/;\s*filename=(?:"((?:\\.|[^"])*)"|([^;]+))/i);
  return plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2]?.trim();
}

export function driveFolder(link) {
  if (!URL.canParse(link)) return;
  const { origin, pathname, searchParams } = new URL(link);
  const match = pathname.match(/^\/drive\/(?:u\/(\d+)\/)?folders\/([\w-]+)\/?$/);
  if (origin !== "https://drive.google.com" || !match) return;
  const params = new URLSearchParams({ folder: match[2] });
  const account = match[1] ?? searchParams.get("authuser");
  if (/^\d+$/.test(account)) params.set("authuser", account);
  if (valid(searchParams.get("resourcekey"))) params.set("folderkey", searchParams.get("resourcekey"));
  return params;
}

async function readBody(response, budget) {
  const reader = response.body.getReader();
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    budget.bytes -= value.length;
    if (budget.bytes < 0) {
      await reader.cancel();
      throw new Error(budget.message);
    }
    chunks.push(value);
  }
  return new Blob(chunks);
}

const downloadEndpoint = "https://drive.usercontent.google.com/download";

function warningFields(html, id) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const form = doc.querySelector("form#download-form");
  if (doc.title !== "Google Drive - Virus scan warning" ||
      doc.querySelector(".uc-warning-caption")?.textContent.trim() !== "Google Drive can't scan this file for viruses." ||
      form?.getAttribute("action") !== downloadEndpoint || form.method !== "get") return;
  const fields = new FormData(form);
  if (fields.get("id") !== id || fields.get("export") !== "download" ||
      !fields.get("confirm") || !fields.get("uuid")) return;
  return fields;
}

async function attachment(params, budget, expectedName, approval) {
  const url = new URL(downloadEndpoint);
  for (const key of ["id", "authuser", "resourcekey"]) {
    if (params.has(key)) url.searchParams.set(key, params.get(key));
  }
  url.searchParams.set("export", "download");
  if (approval) {
    for (const key of ["confirm", "uuid", "at"]) {
      if (approval.has(key)) url.searchParams.set(key, approval.get(key));
    }
  }
  const response = await fetch(url, {
    credentials: "include", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000)
  });
  const name = attachmentName(response.headers.get("Content-Disposition") ?? "");
  if (!approval && response.ok && !name && /\.m?js$/i.test(expectedName) &&
      /^text\/html\b/i.test(response.headers.get("Content-Type"))) {
    const body = await readBody(response, budget);
    const fields = body.size <= 65536 && warningFields(await body.text(), params.get("id"));
    if (fields) return { confirm: () => attachment(params, budget, expectedName, fields) };
    throw new Error("Drive didn’t return a script.");
  }
  if (!response.ok || !name) {
    await response.body?.cancel();
    throw new Error("Drive didn’t return a file. Check that you can download it in this browser profile.");
  }
  if (expectedName ? name !== expectedName : !/\.html?$/i.test(name)) {
    await response.body.cancel();
    if (expectedName) throw new Error("Drive returned a different filename.");
    throw new Error("Choose an .html or .htm file in Google Drive.");
  }
  return { name, blob: await readBody(response, budget) };
}

export async function download(params) {
  const { name, blob } = await attachment(params, {
    bytes: 10 * 1024 * 1024, message: "This file exceeds the 10 MiB preview limit."
  });
  return { name, html: await blob.text() };
}

export function folderEntries(html, parent) {
  // Drive embeds its initial listing as a JS-escaped JSON string. Never run page code.
  const encoded = html.match(/window\[['"]_DRIVE_ivd['"]\]\s*=\s*'([^']*)'/)?.[1];
  if (!encoded) throw new Error("Folder listing unavailable.");
  const [rows] = JSON.parse(JSON.parse('"' + encoded.replace(/\\x([\da-f]{2})/gi, "\\u00$1") + '"'));
  return (rows ?? []).filter(([id, parents, name]) =>
    valid(id) && Array.isArray(parents) && parents.includes(parent) && typeof name === "string"
  ).map(([id, , name, mime]) => ({ id, name, mime }));
}

export function folderReader(params) {
  const root = params.get("folder");
  const account = params.get("authuser");
  const listings = new Map();
  const files = new Map();
  const budget = { bytes: 32 * 1024 * 1024, message: "Folder preview limit reached." };

  async function list(id) {
    if (!valid(id)) throw new Error("Invalid folder.");
    if (!listings.has(id)) {
      if (listings.size >= 16) throw new Error("Too many folders.");
      const url = new URL("https://drive.google.com/drive/folders/" + id);
      if (account) url.searchParams.set("authuser", account);
      if (id === root && valid(params.get("folderkey"))) url.searchParams.set("resourcekey", params.get("folderkey"));
      listings.set(id, fetch(url, {
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(20000)
      }).then(async response => {
        if (!response.ok) throw new Error("Cannot open folder.");
        const body = await readBody(response, budget);
        const entries = folderEntries(await body.text(), id);
        if (id === root && !entries.some(entry => entry.id === params.get("id"))) {
          throw new Error("HTML file missing from this folder.");
        }
        return entries;
      }));
    }
    return listings.get(id);
  }

  return async parts => {
    let parent = root;
    for (const [i, part] of parts.entries()) {
      const matches = (await list(parent)).filter(entry => entry.name === part);
      if (matches.length !== 1) throw new Error("Missing or duplicate filename.");
      const { id, mime } = matches[0];
      if (i < parts.length - 1) {
        if (mime !== "application/vnd.google-apps.folder") throw new Error("Not a folder.");
        parent = id;
        continue;
      }
      if (mime?.startsWith("application/vnd.google-apps.")) throw new Error("Unsupported Drive item.");
      if (!files.has(id)) {
        if (files.size >= 64) throw new Error("Too many assets.");
        const query = new URLSearchParams({ id });
        if (account) query.set("authuser", account);
        files.set(id, attachment(query, budget, part));
      }
      const request = files.get(id);
      const result = await request;
      if (!result.confirm) return result.blob;
      return { confirm() {
        if (files.get(id) === request) files.set(id, result.confirm());
        return files.get(id);
      } };
    }
  };
}
