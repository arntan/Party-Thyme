import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { listGames } from "../games/registry.js";

const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");

test("platform files do not hardcode any game id", async () => {
  const ids = listGames().map((g) => g.id);
  for (const file of ["host.html", "play.html", "common.html", "platform/campaign.js", "worker.js"]) {
    const src = await read(file);
    for (const id of ids) assert.ok(!src.includes('"' + id + '"'), file + " names game " + id);
  }
});

test("every registered game has a UI file that registers its screens and parses", async () => {
  const ui = await read("games/ui-registry.js");
  for (const game of listGames()) {
    const src = (await Promise.all([...ui.matchAll(/from "\.\/([^"]+\.ui\.html)"/g)].map((m) => read("games/" + m[1])))).join("\n");
    assert.ok(src.includes('GameUI["' + game.id + '"]'), "no UI registered for " + game.id);
    assert.ok(src.includes("hostScreen") && /player\s*[(:]/.test(src), game.id + " needs hostScreen and player");
  }
  for (const m of ui.matchAll(/from "\.\/([^"]+\.ui\.html)"/g)) {
    const html = await read("games/" + m[1]);
    for (const s of [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]) new vm.Script(s[1], { filename: m[1] });
  }
});
