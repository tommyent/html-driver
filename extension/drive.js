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

export async function download(params) {
  const url = new URL("https://drive.usercontent.google.com/download");
  url.search = params;
  url.searchParams.set("export", "download");
  const response = await fetch(url, {
    credentials: "include", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000)
  });
  const name = attachmentName(response.headers.get("Content-Disposition") ?? "");
  if (!response.ok || !name) {
    await response.body?.cancel();
    throw new Error("Drive didn’t return a file. Check that you can download it in this browser profile.");
  }
  if (!/\.html?$/i.test(name)) {
    await response.body.cancel();
    throw new Error("Choose an .html or .htm file in Google Drive.");
  }

  const limit = 10 * 1024 * 1024;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let html = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error("This file exceeds the 10 MiB preview limit.");
    }
    html += decoder.decode(value, { stream: true });
  }
  return { name, html: html + decoder.decode() };
}
