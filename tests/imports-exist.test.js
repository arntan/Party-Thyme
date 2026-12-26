import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";

test("every local file the Worker imports exists (a missing one breaks the Cloudflare build)", async () => {
  const src = await readFile(new URL("../worker.js", import.meta.url), "utf8");
  const paths = [...src.matchAll(/from\s+"(\.[^"]+)"/g)].map((m) => m[1]);
  assert.ok(paths.length > 0);
  for (const p of paths) await access(new URL("../" + p, import.meta.url)).catch(() => assert.fail("missing import: " + p));
});
