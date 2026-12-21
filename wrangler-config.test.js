import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
const config = JSON.parse((await read("wrangler.jsonc")).replace(/^\s*\/\/.*$/gm, ""));

test("every Durable Object binding is also declared for Previews", () => {
  const production = config.durable_objects?.bindings || [];
  const previews = config.previews?.durable_objects?.bindings || [];
  assert.ok(production.length, "expected at least one Durable Object binding");
  for (const binding of production) {
    assert.ok(
      previews.some((p) => p.name === binding.name && p.class_name === binding.class_name),
      `Previews do not inherit bindings: add ${binding.name} to previews.durable_objects.bindings`
    );
  }
});

test("the Worker only reads env bindings that the configuration declares", async () => {
  const declared = new Set([...(config.durable_objects?.bindings || []).map((b) => b.name), config.assets?.binding].filter(Boolean));
  const used = new Set([...(await read("worker.js")).matchAll(/\benv\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]));
  for (const name of used) assert.ok(declared.has(name), `worker.js uses env.${name} but wrangler.jsonc does not declare it`);
});
