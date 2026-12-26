import test from "node:test";
import assert from "node:assert/strict";
import * as al from "../games/alien-among-us.js";
import { validateGameModule } from "../games/contract.js";
import { room, play, allViews } from "./party-harness.js";

test("alien-among-us satisfies the platform contract", () => assert.ok(validateGameModule(al)));

for (const n of [4, 5, 8, 12]) {
  test(`alien-among-us: complete game with ${n} players`, () => {
    const r = room(al, n, { rounds: 3 });
    assert.equal(r.begin(), undefined);
    const aliens = [];
    let lastRound = 0;
    play(r, { onStep: (rr) => { allViews(rr); if (rr.state.round !== lastRound) { lastRound = rr.state.round; aliens.push(rr.state.alien); } } });
    assert.equal(r.state.phase, "final");
    assert.equal(aliens.length, 3);
    assert.equal(new Set(aliens).size, 3, "a different alien each round");
    assert.equal(al.getResults(r.state).placements.length, n);
  });
}

test("alien-among-us: secrecy, validation, scoring", () => {
  const r = room(al, 5, { rounds: 1 }); r.begin();
  const st = r.state, alien = st.alien, crew = st.ids.filter((i) => i !== alien);
  const av = JSON.stringify(r.view(alien));
  assert.ok(!av.includes(st.loc), "alien view never contains the location");
  assert.equal(r.view(alien).role, "alien");
  assert.equal(r.view(crew[0]).loc, st.loc);
  for (const role of ["host", "tv"]) assert.ok(!JSON.stringify(r.view("none", role)).includes(st.loc), role + " cannot see the location");
  assert.match(r.send(crew[0], { type: "clue", word: "  " }), /single word/);
  assert.equal(r.send(crew[0], { type: "clue", word: "Hot" }), undefined);
  assert.match(r.send(crew[0], { type: "clue", word: "again" }), /already/);
  assert.equal(st.phase, "clue");
  assert.match(r.send(crew[1], { type: "vote", id: alien }) ?? "", /^$/);
});

test("alien-among-us: crew catches alien and alien guesses wrong / right / escapes", () => {
  const setup = () => { const r = room(al, 5, { rounds: 1 }); r.begin(); for (const id of r.state.ids) r.send(id, { type: "clue", word: "w" + id }); assert.equal(r.state.phase, "discuss"); r.tick(); return r; };
  // caught, wrong guess
  let r = setup(), st = r.state; assert.equal(st.phase, "vote");
  const alien = st.alien, crew = st.ids.filter((i) => i !== alien);
  assert.match(r.send(crew[0], { type: "vote", id: crew[0] }), /yourself/);
  assert.match(r.send(crew[0], { type: "vote", id: "nobody" }), /Pick/);
  for (const id of crew) r.send(id, { type: "vote", id: alien });
  r.send(alien, { type: "vote", id: crew[0] });
  assert.equal(st.phase, "guess");
  assert.match(r.send(crew[0], { type: "guess", loc: st.loc }), /Only the alien/);
  assert.match(r.send(alien, { type: "guess", loc: "Nowhere" }), /Pick one/);
  const wrong = st.choices.find((c) => c !== st.loc);
  r.send(alien, { type: "guess", loc: wrong });
  assert.equal(st.phase, "reveal"); assert.equal(st.last.caught, true);
  assert.equal(st.scores[crew[0]], 300); assert.equal(st.scores[alien], 0);
  // caught, right guess
  r = setup(); st = r.state;
  for (const id of st.ids.filter((i) => i !== st.alien)) r.send(id, { type: "vote", id: st.alien });
  r.send(st.alien, { type: "vote", id: st.ids.find((i) => i !== st.alien) });
  r.send(st.alien, { type: "guess", loc: st.loc });
  assert.equal(st.scores[st.alien], 300);
  // escapes: split vote
  r = setup(); st = r.state;
  const c2 = st.ids.filter((i) => i !== st.alien);
  r.send(c2[0], { type: "vote", id: c2[1] }); r.send(c2[1], { type: "vote", id: c2[0] });
  r.send(c2[2], { type: "vote", id: c2[0] }); r.send(c2[3], { type: "vote", id: c2[1] });
  r.send(st.alien, { type: "vote", id: c2[0] });
  assert.equal(st.phase, "reveal"); assert.equal(st.last.caught, false);
  assert.equal(st.scores[st.alien], 400);
});

test("alien-among-us: skip, idle players, too few players, rematch, no-vote timeout", () => {
  assert.match(room(al, 3).begin(), /at least 4/);
  const r = room(al, 5, { rounds: 2 }); r.begin();
  r.send("host", { type: "skip" }, "host"); assert.equal(r.state.phase, "discuss");
  play(r, { idle: ["p4"] }); assert.equal(r.state.phase, "final");
  al.reset(r.state); assert.equal(r.begin(), undefined);
  r.send("host", { type: "end" }, "host"); assert.equal(r.state.phase, "final");
});
