const media = new Map(Object.entries({
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf"
}));

export function relativePath(url, base = []) {
  const path = url.trim().split(/[?#]/, 1)[0];
  if (!path || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(path)) return;
  const parts = [...base];
  for (const segment of path.split("/")) {
    const name = decodeURIComponent(segment);
    if (/[\\/\0]/.test(name)) throw new Error("Invalid path.");
    if (!name || name === ".") continue;
    if (name === "..") {
      if (!parts.length) throw new Error("Path outside preview folder.");
      parts.pop();
    } else {
      parts.push(name);
    }
  }
  if (!parts.length || parts.length > 12) throw new Error("Invalid asset path.");
  return parts;
}

function dataURL(blob, type) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob.slice(0, blob.size, type));
  });
}

export async function prepare(html, read, scripts, approve) {
  const missing = new Set();
  const warnings = new Map();
  const deferred = [];
  let references = 0;
  let remaining = 64 * 1024 * 1024;

  async function resolve(url, kind, base = [], imports = []) {
    try {
      const path = relativePath(url, base);
      if (!path) return url;
      if (!read || remaining <= 0 || ++references > 512) throw new Error();
      const ext = path.at(-1).split(".").pop().toLowerCase();
      const type = kind === "style" && ext === "css" ? "text/css"
        : kind === "script" && ["js", "mjs"].includes(ext) ? "text/javascript"
        : kind === "media" && media.get(ext);
      if (!type) throw new Error();
      const key = path.join("/");
      if (imports.includes(key) || imports.length > 6) throw new Error();
      let blob = await read(path);
      if (kind === "script" && blob.confirm) {
        warnings.set(key, blob.confirm);
        return;
      }
      if (kind === "style") {
        const text = await css(await blob.text(), path.slice(0, -1), [...imports, key]);
        blob = new Blob([text]);
      }
      remaining -= blob.size;
      if (remaining < 0) throw new Error();
      const fragment = url.indexOf("#");
      const suffix = fragment < 0 ? "" : "#" + encodeURIComponent(decodeURIComponent(url.slice(fragment + 1)));
      return (await dataURL(blob, type)) + suffix;
    } catch {
      if (missing.size < 20) missing.add([...base, url].join("/").slice(0, 200));
      return url;
    }
  }

  async function css(text, base, imports) {
    // Keep comments and quoted CSS strings intact while resolving url() and @import.
    const tokens = /\/\*[^]*?\*\/|(@import\s+)?(?:url\(\s*("[^"]*"|'[^']*'|[^)'"]+)\s*\)|("[^"]*"|'[^']*'))/gi;
    let output = "", offset = 0;
    for (const match of text.matchAll(tokens)) {
      const [token, prefix, fn, quoted] = match;
      if (!fn && !prefix) continue;
      const url = (fn ?? quoted).trim().replace(/^(['"])(.*)\1$/, "$2");
      const value = await resolve(url, prefix ? "style" : "media", base, imports);
      if (value === url) continue;
      output += text.slice(offset, match.index) + (prefix ?? "") + 'url("' + value + '")';
      offset = match.index + token.length;
    }
    return output + text.slice(offset);
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const base of doc.querySelectorAll("base")) base.remove();
  const base = doc.createElement("base");
  base.setAttribute("href", "about:srcdoc");
  doc.head.prepend(base);
  for (const node of doc.querySelectorAll("style,[style],link[href],img,source,script[src],image[href],video[poster]")) {
    const rewrite = async (key, type) => {
      if (!node.hasAttribute(key)) return;
      const value = await resolve(node.getAttribute(key), type);
      if (value === undefined) deferred.push(node);
      else node.setAttribute(key, value);
    };
    if (node.hasAttribute("style")) node.setAttribute("style", await css(node.getAttribute("style")));
    switch (node.localName) {
      case "style": node.textContent = await css(node.textContent); break;
      case "link": if (node.relList.contains("stylesheet")) await rewrite("href", "style"); break;
      case "script": if (scripts) await rewrite("src", "script"); break;
      case "image": await rewrite("href", "media"); break;
      case "video": await rewrite("poster", "media"); break;
      case "img":
      case "source":
        await rewrite("src", "media");
        if (node.hasAttribute("srcset")) {
          const candidates = [];
          for (const [, url, descriptor] of node.getAttribute("srcset").matchAll(/([^\s,]\S*?)(?:\s+([^,]+))?(?:,\s+|$)/g)) {
            candidates.push((await resolve(url, "media")) + (descriptor ? " " + descriptor : ""));
          }
          if (candidates.length) node.setAttribute("srcset", candidates.join(", "));
        }
    }
  }
  if (warnings.size) {
    if (!await approve([...warnings.keys()])) return null;
    for (const confirm of warnings.values()) await confirm();
    for (const node of deferred) {
      const src = await resolve(node.getAttribute("src"), "script");
      if (!src?.startsWith("data:text/javascript")) throw new Error("Script unavailable.");
      node.setAttribute("src", src);
    }
  }
  return { html: doc.documentElement.outerHTML, missing: [...missing] };
}
