import test from "node:test";
import assert from "node:assert/strict";
import * as df from "../games/doodle-fibs.js";
import { validateGameModule } from "../games/contract.js";
import { room, play, allViews } from "./party-harness.js";

const GOOD = JSON.stringify({ w: 800, h: 600, s: [[1, 8, 10, 10, 200, 200, 300, 100]] });
test("doodle-fibs satisfies the platform contract", () => assert.ok(validateGameModule(df)));

for (const n of [3, 4, 6, 12]) {
  test(`doodle-fibs: complete game with ${n} players`, () => {
    const r = room(df, n, { rounds: 2 });
    assert.equal(r.begin(), undefined);
    play(r, { onStep: (rr) => allViews(rr) });
    assert.equal(r.state.phase, "final");
    assert.equal(df.getResults(r.state).placements.length, n);
    assert.ok(Object.values(r.state.scores).some((s) => s > 0));
  });
}

test("doodle-fibs: drawers rotate so everybody draws, never more than 5 per round", () => {
  const r = room(df, 7, { rounds: 2 }); r.begin();
  const seen = new Set(r.state.drawers); assert.equal(r.state.drawers.length, 5);
  while (r.state.round === 1) r.tick();
  r.state.drawers.forEach((d) => seen.add(d));
  assert.equal(seen.size, 7);
});

function toFib(n = 4) {
  const r = room(df, n, { rounds: 1 }); r.begin(); const st = r.state;
  for (const d of st.drawers) assert.equal(r.send(d, { type: "draw", data: GOOD }), undefined);
  assert.equal(st.phase, "fib"); return r;
}

test("doodle-fibs: drawing validation and secrecy", () => {
  const r = room(df, 4, { rounds: 1 }); r.begin(); const st = r.state, d = st.drawers[0];
  assert.match(r.send(d, { type: "draw", data: "nope" }), /Invalid|big/);
  assert.match(r.send(d, { type: "draw", data: JSON.stringify({ s: [] }) }), /Draw something/);
  assert.ok(JSON.stringify(r.view(d)).includes(st.prompt[d]));
  const other = st.drawers[1];
  assert.ok(!JSON.stringify(r.view(other)).includes(st.prompt[d]), "other players never see my prompt");
  assert.ok(!JSON.stringify(r.view("none", "host")).includes(st.prompt[d]), "host does not see prompts while drawing");
  r.send(d, { type: "draw", data: GOOD });
  assert.match(r.send(d, { type: "draw", data: GOOD }), /already/);
});

test("doodle-fibs: fibs, options, picks, blobs and scoring", () => {
  const r = toFib(4), st = r.state, d = st.drawings[0], real = d.prompt;
  const others = st.ids.filter((i) => i !== d.by);
  assert.match(r.send(d.by, { type: "fib", text: "mine" }), /your drawing/);
  assert.match(r.send(others[0], { type: "fib", text: "  " }), /Write a fake/);
  assert.match(r.send(others[0], { type: "fib", text: real.toUpperCase() + "!" }), /Too close/);
  assert.ok(!JSON.stringify(r.view(others[0])).includes(real), "real title hidden during fib");
  assert.equal(r.send(others[0], { type: "fib", text: "Banana Moon" }), undefined);
  assert.equal(r.send(others[1], { type: "fib", text: "banana moon" }), undefined, "duplicates are allowed");
  assert.equal(r.send(others[2], { type: "fib", text: "Soggy Hat" }), undefined);
  assert.equal(st.phase, "pick");
  assert.equal(st.options.length, 3, "duplicate fibs merge");
  const ri = st.options.findIndex((o) => o.real), bi = st.options.findIndex((o) => o.text === "Banana Moon"), si = st.options.findIndex((o) => o.text === "Soggy Hat");
  assert.ok(!JSON.stringify(r.view(others[0]).options).includes('"real"'));
  assert.match(r.send(d.by, { type: "pick", i: ri }), /your drawing/);
  assert.match(r.send(others[0], { type: "pick", i: bi }), /own fib/);
  assert.match(r.send(others[0], { type: "pick", i: 9 }), /Pick one/);
  const before = { ...st.scores };
  r.send(others[0], { type: "pick", i: ri });   // real
  r.send(others[1], { type: "pick", i: si });   // fooled by Soggy Hat (others[2])
  r.send(others[2], { type: "pick", i: bi });   // fooled by the Banana Moon pair
  assert.equal(st.phase, "reveal");
  const gain = (id) => st.scores[id] - before[id];
  assert.equal(gain(others[0]), 300 + 150, "picked real and fooled others[2]");
  assert.equal(gain(others[1]), 150, "co-author of the duplicate fib");
  assert.equal(gain(others[2]), 150);
  assert.equal(gain(d.by), 100);
  // drawing blob rules
  assert.ok(df.readBlob(st, r.players, { role: "player", id: others[0] }, d.ref));
  assert.equal(df.readBlob(st, r.players, { role: "player", id: others[0] }, "d999"), null);
  const next = st.drawings[1]?.ref;
  if (next) assert.equal(df.readBlob(st, r.players, { role: "tv" }, next), null, "later drawings are not fetchable early");
});

test("doodle-fibs: missing drawings, no fibs, skip, end, too few players, rematch", () => {
  assert.match(room(df, 2).begin(), /at least 3/);
  const r = room(df, 4, { rounds: 1 }); r.begin();
  r.tick(); // nobody drew
  assert.equal(r.state.phase, "final");
  df.reset(r.state); assert.equal(r.begin(), undefined);
  r.send(r.state.drawers[0], { type: "draw", data: GOOD }); r.tick();
  assert.equal(r.state.phase, "fib"); r.tick(); // nobody fibs -> single option -> straight to reveal
  assert.equal(r.state.phase, "reveal");
  r.send("host", { type: "skip" }, "host"); assert.equal(r.state.phase, "final");
  play(room(df, 5, { rounds: 1 }), { idle: ["p0", "p1"] });
});
