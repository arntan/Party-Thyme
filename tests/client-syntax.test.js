import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

for (const file of ["host.html", "play.html", "games.html", "index.html"]) {
  test(file + " inline scripts parse", async () => {
    const html = await readFile(new URL("../" + file, import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script(?:\\s[^>]*)?>([\\s\\S]*?)<\\/script>/gi)]
      .map(match => match[1])
      .filter(source => source.trim());
    assert.ok(scripts.length, "expected at least one inline script");
    for (const source of scripts) new vm.Script(source, { filename: file });
  });
}
