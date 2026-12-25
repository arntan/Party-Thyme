import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
const PLATFORM_COLOURS = /#F3EBDD|#315B3D|#D5A84B|#D98270/i;

test("the beige and green palette lives only in platform/theme.html", async () => {
  for (const file of ["common.html", "host.html", "play.html"]) {
    assert.ok(!PLATFORM_COLOURS.test(await read(file)), file + " must not contain the platform palette");
  }
  assert.match(await read("platform/theme.html"), PLATFORM_COLOURS);
});

test("host and player pages are never switched into the platform theme", async () => {
  for (const file of ["host.html", "play.html"]) {
    const source = await read(file);
    assert.ok(!/<body[^>]*platform-shell/.test(source), file + ": <body> must stay in the game theme");
    assert.ok(!/classList\.(add|toggle)\(["']platform-shell["']\)/.test(source), file + ": must not toggle the page theme");
  }
});

test("only the home page and game library are fully platform-themed", async () => {
  for (const file of ["index.html", "games.html"]) assert.match(await read(file), /<body class="platform-shell">/);
});

test("the shared stylesheet has no stray literal \\n sequences", async () => {
  assert.ok(!/\}\\n/.test(await read("common.html")));
});

test("back buttons sit in the page flow (no fixed overlay that pushes the page down)", async () => {
  const css = (await read("common.html")) + (await read("platform/theme.html"));
  assert.ok(!/\.platform-back/.test(css) && !/:has\(#platformBack\)/.test(css));
});
