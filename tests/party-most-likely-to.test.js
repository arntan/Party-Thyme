import test from "node:test";
import assert from "node:assert/strict";
import * as mlt from "../games/most-likely-to.js";
import { validateGameModule } from "../games/contract.js";
import { room, play, allViews } from "./party-harness.js";

test("most-likely-to satisfies the platform contract", () => assert.ok(validateGameModule(mlt)));

for (const n of [3, 4, 8, 20]) {
  test(`most-likely-to: complete game with ${n} players`, () => {
    const r = room(mlt, n, { rounds: 5 });
    assert.equal(r.begin(), undefined);
    const seen = new Set();
    play(r, { onStep: (rr) => { seen.add(rr.state.phase); allViews(rr); } });
    assert.ok(seen.has("reveal"));
    const res = mlt.getResults(r.state, r.players);
    assert.equal(res.placements.length, n);
    // each round hands out exactly: votes*100 to candidates + 100 per voter who voted for a winner
    const total = Object.values(r.state.scores).reduce((a, b) => a + b, 0);
    assert.ok(total >= 5 * n * 100 && total <= 5 * n * 200, "score total " + total);
  });
}

test("most-likely-to: cannot vote for yourself, twice, or for a stranger; votes are hidden until the reveal", () => {
  const r = room(mlt, 4); r.begin();
  assert.match(r.send("p0", { type: "vote", id: "p0" }), /yourself/);
  assert.match(r.send("p0", { type: "vote", id: "nobody" }), /one of the players/);
  assert.equal(r.send("p0", { type: "vote", id: "p1" }), undefined);
  assert.match(r.send("p0", { type: "vote", id: "p2" }), /already/);
  const host = JSON.stringify(r.view("none", "host"));
  assert.ok(!host.includes('"mine"') || host.includes('"mine":null'), "host cannot see whom anyone voted for");
  assert.ok(!/"cast"/.test(host), "no vote list before the reveal");
  assert.ok(!JSON.stringify(r.view("p1")).includes("p0\":\"p1"), "votes are not in other players' views");
});

test("most-likely-to: early advance when all vote, scoring, ties, skip and end", () => {
  const r = room(mlt, 4, { rounds: 3 }); r.begin();
  r.send("p0", { type: "vote", id: "p3" }); r.send("p1", { type: "vote", id: "p3" }); r.send("p2", { type: "vote", id: "p3" });
  assert.equal(r.state.phase, "vote");
  r.send("p3", { type: "vote", id: "p0" });
  assert.equal(r.state.phase, "reveal");
  assert.equal(r.state.scores.p3, 300 + 0, "three votes");
  assert.equal(r.state.scores.p0, 100 + 100, "one vote and... voted with winner");
  assert.equal(r.state.scores.p1, 100); assert.equal(r.state.scores.p3, 300);
  r.send("host", { type: "skip" }, "host");
  assert.equal(r.state.phase, "vote"); assert.equal(r.state.ri, 1);
  // nobody votes: round still ends at the deadline and awards nothing
  r.tick(); assert.equal(r.state.phase, "reveal");
  assert.deepEqual(r.state.last.winners, []);
  r.send("host", { type: "end" }, "host");
  assert.equal(r.state.phase, "final");
  assert.ok(mlt.getResults(r.state));
});

test("most-likely-to: too few players, idle players and rematch", () => {
  assert.match(room(mlt, 2).begin(), /at least 3/);
  const r = room(mlt, 5, { rounds: 3 }); r.begin();
  play(r, { idle: ["p4"] });
  assert.equal(r.state.phase, "final");
  mlt.reset(r.state);
  assert.equal(r.state.phase, "lobby");
  assert.equal(r.begin(), undefined);
});
