import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { driveFile, download, attachmentName } from "./extension/drive.js";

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
