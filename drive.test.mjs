import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { driveFile, driveFolder, folderReader, download, attachmentName } from "./extension/drive.js";
import { relativePath, prepare } from "./extension/assets.js";

const source = name => readFileSync(new URL("./extension/" + name, import.meta.url), "utf8");
const manifest = JSON.parse(source("manifest.json"));

test("both browsers open the selected Drive file from the toolbar", async () => {
  const { service_worker, scripts } = manifest.background;
  for (const [namespace, entry] of [["chrome", service_worker], ["browser", scripts[0]]]) {
    let click, opened;
    globalThis[namespace] = {
      action: { onClicked: { addListener: listener => { click = listener; } } },
      scripting: { executeScript: async () => [{ result: "file_2" }] },
      runtime: { getURL: path => "https://example.org/" + path },
      tabs: { create: ({ url }) => { opened = url; } }
    };
    try {
      await import("./extension/" + entry + "?" + namespace);
      await click({ id: 1, url: "https://drive.google.com/drive/u/2/my-drive" });
      assert.equal(opened, "https://example.org/viewer.html#id=file_2&authuser=2");
      await click({ id: 1, url: "https://drive.google.com/drive/u/2/folders/demo?resourcekey=key" });
      assert.equal(opened, "https://example.org/viewer.html#id=file_2&authuser=2&folder=demo&folderkey=key");
    } finally {
      delete globalThis[namespace];
    }
  }
});

test("both preview policies allow HTTPS only for images, styles and fonts", () => {
  const preview = source("viewer.js").match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const policy of [manifest.content_security_policy.extension_pages, preview]) {
    const directives = policy.split(";").map(rule => rule.trim().split(/\s+/));
    assert.deepEqual(directives.filter(rule => rule.includes("https:")).map(rule => rule[0]).sort(),
      ["font-src", "img-src", "style-src"]);
    assert.match(policy, /default-src 'none';/);
    assert.match(policy, /form-action 'none'(;|$)/);
  }
  assert.match(source("viewer.html"), /<iframe\b[^>]* sandbox=""/);
  const runner = manifest.content_security_policy.sandbox;
  assert.match(runner, /^sandbox allow-scripts; default-src 'none';/);
  assert.doesNotMatch(runner, /allow-same-origin|allow-forms|allow-popups|https?:/);
  assert.deepEqual(manifest.sandbox.pages, ["runner.html"]);
});

test("both preview modes anchor fragment links to about:srcdoc and strip document base tags", async t => {
  const viewer = source("viewer.js");
  const preview = viewer.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const policy of [manifest.content_security_policy.extension_pages, manifest.content_security_policy.sandbox, preview]) {
    assert.match(policy, /(?:^|;\s*)base-uri about:(?:;|$)/);
  }
  assert.match(viewer, /postMessage\("<!doctype html>" \+ html, "\*"\)/);

  const removed = [];
  const prepended = [];
  const baseNodes = [{ remove() { removed.push("base-1"); } }, { remove() { removed.push("base-2"); } }];
  globalThis.DOMParser = class {
    parseFromString() {
      return {
        head: { prepend: node => prepended.push(node) },
        createElement: tag => {
          const attrs = {};
          return { tag, attrs, setAttribute: (k, v) => { attrs[k] = v; } };
        },
        querySelectorAll: selector => selector === "base" ? baseNodes : [],
        documentElement: { outerHTML: '<html><head data-preview-config="present"><base href="about:srcdoc"></head><body></body></html>' }
      };
    }
  };
  t.after(() => { delete globalThis.DOMParser; });
  const result = await prepare('<html><head data-preview-config="present"><base href="https://example.org/"></head><body></body></html>');
  assert.deepEqual(removed, ["base-1", "base-2"]);
  assert.deepEqual(prepended.map(({ tag, attrs }) => ({ tag, attrs })), [{ tag: "base", attrs: { href: "about:srcdoc" } }]);
  assert.equal(result.html, '<html><head data-preview-config="present"><base href="about:srcdoc"></head><body></body></html>');
});

test("asset paths stay inside the selected folder, including CSS paths", () => {
  assert.deepEqual(relativePath("./icons/map%20pin.svg?v=3#pin"), ["icons", "map pin.svg"]);
  assert.deepEqual(relativePath("../fonts/title.woff2", ["styles"]), ["fonts", "title.woff2"]);
  for (const url of ["https://example.org/x.png", "//example.org", "data:image/png;base64,AAAA", "#shape"]) {
    assert.equal(relativePath(url), undefined);
  }
  for (const url of ["../x.png", "css/%2e%2e/../x", "foo%2fbar", "..%5cfoo", "%00"]) {
    assert.throws(() => relativePath(url));
  }
  assert.equal(driveFolder("https://drive.google.com.example.org/drive/folders/demo"), undefined);
});

test("resolve by parent and name, reject ambiguous paths and cache each download", async t => {
  const root = "https://drive.google.com/drive/folders/";
  const page = rows => new Response("window['_DRIVE_ivd'] = '" +
    JSON.stringify([rows]).replaceAll('"', '\\x22') + "';");
  const requests = t.mock.method(globalThis, "fetch", async url => {
    if (url.href === root + "demo?authuser=1&resourcekey=key") return page([
      ["file", ["demo"], "index.html", "text/html"],
      ["dir", ["demo"], "assets", "application/vnd.google-apps.folder"],
      ["x", ["demo"], "same.png", "image/png"], ["y", ["demo"], "same.png", "image/png"],
      ["wrong", ["other"], "private.png", "image/png"]
    ]);
    if (url.href === root + "dir?authuser=1") return page([["img", ["dir"], "a.png", "image/png"]]);
    assert.equal(url.href, "https://drive.usercontent.google.com/download?id=img&authuser=1&export=download");
    return new Response("image", { headers: { "Content-Disposition": 'attachment; filename="a.png"' } });
  });
  const params = new URLSearchParams("id=file&folder=demo&folderkey=key&authuser=1");
  const read = folderReader(params);
  await assert.rejects(read(["same.png"]), /duplicate/);
  await assert.rejects(read(["private.png"]), /Missing/);
  const path = ["assets", "a.png"];
  const [one, two] = await Promise.all([read(path), read(path)]);
  assert.equal(await one.text(), "image");
  assert.equal(two, one);
  assert.equal(requests.mock.callCount(), 3);
  params.set("id", "elsewhere");
  await assert.rejects(folderReader(params)(path), /HTML file missing/);
});

test("a Drive warning requires approval for the exact script and never retries automatically", async t => {
  const endpoint = "https://drive.usercontent.google.com/download";
  const rows = [["page", ["root"], "index.html"], ["js", ["root"], "demo.js"]];
  const page = "window['_DRIVE_ivd'] = '" + JSON.stringify([rows]).replaceAll('"', '\\x22') + "';";
  const fields = { id: "js", export: "download", confirm: "yes", uuid: "one", at: "test", extra: "ignored" };
  const form = { method: "get", getAttribute: () => endpoint };
  const doc = {
    title: "Google Drive - Virus scan warning",
    querySelector: selector => selector === "form#download-form" ? form :
      { textContent: "Google Drive can't scan this file for viruses." }
  };
  const original = globalThis.FormData;
  globalThis.DOMParser = class { parseFromString() { return doc; } };
  globalThis.FormData = class extends URLSearchParams { constructor() { super(fields); } };
  t.after(() => { delete globalThis.DOMParser; globalThis.FormData = original; });
  let retries = 0;
  const read = () => folderReader(new URLSearchParams("id=page&folder=root&authuser=2"))(["demo.js"]);
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.hostname === "drive.google.com") return new Response(page);
    assert.equal(options.redirect, "error");
    if (url.searchParams.has("confirm")) {
      retries++;
      assert.equal(url.href, endpoint + "?id=js&authuser=2&export=download&confirm=yes&uuid=one&at=test");
      if (retries === 1) return new Response("demo", { headers: { "Content-Disposition": "attachment; filename=demo.js" } });
    }
    return new Response("warning", { headers: { "Content-Type": "text/html; charset=UTF-8" } });
  });
  const warning = await read();
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(retries, 0);
  const [first, second] = await Promise.all([warning.confirm(), warning.confirm()]);
  assert.equal(first, second);
  assert.equal(await first.blob.text(), "demo");
  assert.equal(retries, 1);
  await assert.rejects((await read()).confirm(), /didn’t return a file/);
  fields.id = "other";
  await assert.rejects(read(), /didn’t return a script/);
  fields.id = "js";
  form.getAttribute = () => "https://example.org/download";
  await assert.rejects(read(), /didn’t return a script/);
  assert.equal(retries, 2);
});

test("Drive links and selected rows retain the account and file-specific resource key", () => {
  const root = "https://drive.google.com";
  assert.equal(String(driveFile(root + "/file/u/1/d/a_B-c/view?resourcekey=0-xyz&usp=sharing")),
    "id=a_B-c&authuser=1&resourcekey=0-xyz");
  assert.equal(String(driveFile(root + "/drive/u/2/folders/abc?resourcekey=folder", "file_2")),
    "id=file_2&authuser=2");
  assert.equal(String(driveFile(root + "/open?id=abc&authuser=0")), "id=abc&authuser=0");
  for (const link of ["", root + "/drive/folders/abc", root + "/open?id=a%2Fb",
    "https://drive.google.com.example.org/file/d/abc/view"]) {
    assert.equal(driveFile(link), undefined);
  }
});

test("Drive attachment names support Unicode, escapes and a plain fallback", () => {
  assert.equal(attachmentName("attachment; filename=a.htm; filename*=UTF-8''caf%C3%A9.html"), "café.html");
  assert.equal(attachmentName('attachment; filename="a\\"b.html"'), 'a"b.html');
  assert.equal(attachmentName("attachment; filename=a.HTM; filename*=UTF-8''%zz"), "a.HTM");
  assert.equal(attachmentName("inline; filename=warning.html"), undefined);
});

test("only downloadable HTML within the size limit reaches the preview", async t => {
  const file = driveFile("https://drive.google.com/file/d/abc/view");
  const fetch = t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url.href, "https://drive.usercontent.google.com/download?id=abc&export=download");
    return new Response("<h1>Hello</h1>", { headers: { "Content-Disposition": 'attachment; filename="test.HTML"' } });
  });
  assert.deepEqual(await download(file), { name: "test.HTML", html: "<h1>Hello</h1>" });
  for (const [body, header, error] of [
    ["Sign in", "", /didn’t return a file/],
    ["some text", "attachment; filename=test.txt", /Choose an/],
    [new Uint8Array(10 * 1024 * 1024 + 1), "attachment; filename=big.html", /limit/]
  ]) {
    fetch.mock.mockImplementation(async () => new Response(body, { headers: { "Content-Disposition": header } }));
    await assert.rejects(download(file), error);
  }
});
