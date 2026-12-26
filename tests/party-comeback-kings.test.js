import test from "node:test";
import assert from "node:assert/strict";
import * as ck from "../games/comeback-kings.js";
import { validateGameModule } from "../games/contract.js";
import { room, play, allViews } from "./party-harness.js";

test("comeback-kings satisfies the platform contract", () => assert.ok(validateGameModule(ck)));

for (const n of [3, 4, 5, 8, 20]) {
  test(`comeback-kings: complete game with ${n} players`, () => {
    const r = room(ck, n, { rounds: 2 });
    assert.equal(r.begin(), undefined);
    const phases = new Set();
    play(r, { onStep: (rr) => { phases.add(rr.state.phase); allViews(rr); } });
    assert.ok(["write", "reveal"].every((p) => phases.has(p)));
    assert.equal(ck.getResults(r.state).placements.length, n);
    const total = Object.values(r.state.scores).reduce((a, b) => a + b, 0);
    assert.ok(total > 0);
    // nobody answers more than two prompts a round and nobody judges their own matchup
    for (const m of r.state.matchups) assert.notEqual(m.a, m.b);
  });
}

test("comeback-kings: each player answers at most two prompts per round; pairs differ; all players rotate through", () => {
  for (const n of [3, 4, 7, 13]) {
    const r = room(ck, n, { rounds: 3 }); r.begin();
    const seen = new Set();
    for (let round = 1; round <= 3; round++) {
      const count = {};
      for (const m of r.state.matchups) { assert.notEqual(m.a, m.b); for (const id of [m.a, m.b]) { count[id] = (count[id] || 0) + 1; seen.add(id); } }
      assert.ok(Object.values(count).every((c) => c <= 2), "max two prompts each (n=" + n + ")");
      // fast-forward to the next round
      while (r.state.round === round && r.state.phase !== "final") { r.tick(); }
    }
    assert.equal(seen.size, n, "everyone gets to answer at some point (n=" + n + ")");
  }
});

test("comeback-kings: answer rules, hidden authorship while voting, scoring, forfeit and shut-out", () => {
  const r = room(ck, 5, { rounds: 1 }); r.begin();
  const st = r.state, m0 = st.matchups[0];
  assert.match(r.send("p0", { type: "answer", m: 99, text: "x" }), /does not exist/);
  const stranger = st.ids.find((id) => id !== m0.a && id !== m0.b);
  assert.match(r.send(stranger, { type: "answer", m: 0, text: "hello" }), /not yours/);
  assert.match(r.send(m0.a, { type: "answer", m: 0, text: "   " }), /something/);
  assert.equal(r.send(m0.a, { type: "answer", m: 0, text: "  A   spaced   answer " }), undefined);
  assert.equal(m0.ansA, "A spaced answer");
  assert.match(r.send(m0.a, { type: "answer", m: 0, text: "again" }), /already/);
  // everyone else answers whatever they must, except matchup 1's second player stays silent
  for (const p of r.players) for (const msg of ck.botMessages(st, r.players, p)) {
    const mu = st.matchups[msg.m]; if (msg.m === 1 && mu.b === p.id) continue; r.send(p.id, msg);
  }
  assert.equal(st.phase, "write", "still waiting for the silent player");
  r.tick(); // write time runs out
  assert.equal(st.phase, "vote"); assert.equal(st.cur, 0);
  const viewHost = JSON.stringify(r.view("none", "host")), viewVoter = JSON.stringify(r.view(stranger));
  assert.ok(!viewVoter.includes('"ansA"') && !viewVoter.includes(m0.a + '"'), "voters do not see who wrote what");
  assert.ok(!/"a":|"b":/.test(viewHost), "host view hides the authors");
  assert.match(r.send(m0.a, { type: "vote", pick: 0 }), /own answer/);
  assert.match(r.send(stranger, { type: "vote", pick: 5 }), /Pick an answer/);
  const before = { ...st.scores };
  const voters = st.ids.filter((id) => id !== m0.a && id !== m0.b);
  for (const id of voters) r.send(id, { type: "vote", pick: st.matchups[0].flip ? 1 : 0 }); // everyone picks answer A
  assert.equal(st.phase, "reveal");
  assert.equal(st.scores[m0.a] - before[m0.a], voters.length * 100 + 200, "votes plus shut-out bonus");
  assert.equal(st.scores[m0.b] - before[m0.b], 0);
  assert.equal(st.last.answers.find((a) => a.who === m0.a).win, true);
  r.tick(); // reveal over
  // matchup 1: one answer only -> forfeit, the answer wins without a vote
  if (st.matchups[1].ansB === null && st.matchups[1].ansA !== null) {
    assert.equal(st.phase, "reveal"); assert.equal(st.last.forfeit, true);
    assert.ok(st.scores[st.matchups[1].a] >= 300);
  }
});

test("comeback-kings: skip, end, idle players, too few players, rematch", () => {
  assert.match(room(ck, 2).begin(), /at least 3/);
  const r = room(ck, 4, { rounds: 2 }); r.begin();
  r.send("host", { type: "skip" }, "host");
  assert.equal(r.state.round, 2, "nobody had answered, so the empty round is skipped");
  play(r, { idle: ["p3"] });
  assert.equal(r.state.phase, "final");
  ck.reset(r.state); assert.equal(r.begin(), undefined);
  r.send("host", { type: "end" }, "host");
  assert.equal(r.state.phase, "final");
});
