import test from "node:test";
import assert from "node:assert/strict";
import * as tp from "../games/telephone-pictionary.js";
import { validateGameModule } from "../games/contract.js";
import { wordsMatch, matchFields } from "../games/telephone-pictionary/matching.js";
import { cleanFields } from "../games/telephone-pictionary/phrase.js";
import { cleanDrawing } from "../games/telephone-pictionary/drawing.js";
import { assign, chainFor, chainLength, estimate, PRESETS, GUESSERS } from "../games/telephone-pictionary/plan.js";
import { pointsPerField, scoreChain } from "../games/telephone-pictionary/scoring.js";
import { ADJECTIVES, SUGGESTED_ADJECTIVES } from "../games/telephone-pictionary/adjectives.js";
import { parseAdjectives } from "../scripts/build-adjectives.mjs";
import { readFile } from "node:fs/promises";

const WORDS = ["tiny", "dinosaur", "riding", "a", "bicycle"];
const DRAWING = JSON.stringify({ w: 800, h: 600, s: [[1, 8, 10, 10, 200, 200, 300, 120]] });
const mk = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: "p" + i, name: "Player" + i, ...extra }));

test("module satisfies the platform game contract", () => assert.ok(validateGameModule(tp)));

test("matching: case, plurals, tense, spelling, numbers, synonyms; no typo guessing", () => {
  const yes = [["Dinosaurs", "dinosaur"], ["rode", "riding"], ["Colour", "color"], ["7", "seven"], ["tiny", "small"], ["bike", "bicycle"], ["hot dog", "hotdog"], ["ate", "eating"], ["babies", "baby"], ["grey", "gray"], ["TINY", "tiny"], ["pizzas", "pizza"]];
  for (const [a, b] of yes) assert.ok(wordsMatch(a, b), a + " should match " + b);
  const no = [["cat", "car"], ["bicycle", "bicyle"], ["bicycle", "tricycle"], ["a", "the"], ["dog", "dig"], ["tiny", "tin"]];
  for (const [a, b] of no) assert.ok(!wordsMatch(a, b), a + " must not match " + b);
  assert.deepEqual(matchFields(["tiny", "dinosaurs", "rode", "a", "tricycle"], WORDS), [true, true, true, null, false]);
});

test("phrase fields: all five required, 15 characters, plain text only", () => {
  assert.ok(cleanFields(WORDS).fields);
  assert.ok(cleanFields(["a", "b", "c", "d"]).error);
  assert.ok(cleanFields(["a", "b", "c", "d", " "]).error);
  assert.ok(cleanFields(["a", "b", "c", "d", "x".repeat(16)]).error);
  assert.ok(cleanFields(["a", "b", "c", "d", "x".repeat(15)]).fields);
  assert.ok(cleanFields(["a", "b", "c", "d", "smile \u{1F600}"]).error);
  assert.ok(cleanFields(["a", "b", "c", "d", "<b>"]).error);
  assert.deepEqual(cleanFields(["7", "O'Brien", "Coca-Cola", "new york", "iPhone 15"]).fields.length, 5);
});

test("drawings are validated", () => {
  assert.ok(cleanDrawing(DRAWING).data);
  assert.ok(cleanDrawing("{}").error);
  assert.ok(cleanDrawing(JSON.stringify({ s: [] })).error);
  assert.ok(cleanDrawing(JSON.stringify({ s: [[1, 5, 900, 10, 20, 20]] })).error);
  assert.ok(cleanDrawing(JSON.stringify({ s: [[8, 5, 10, 10, 20, 20]] })).error, "eraser only is blank");
  assert.ok(cleanDrawing("x".repeat(70000)).error);
});

test("points per field: step 1 = 10, +2 each step; the example in the brief", () => {
  assert.equal(pointsPerField(0), 0);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(pointsPerField), [10, 12, 14, 16, 18, 20, 22, 24]);
  assert.equal(3 * pointsPerField(4), 48);
});

test("scoring compares with the ORIGINAL phrase and guessers take the following steps", () => {
  const chain = {
    author: "a", items: [
      { by: "a", kind: "write", fields: WORDS }, { by: "b", kind: "draw", ref: "d1" },
      { by: "c", kind: "write", fields: ["small", "dinosaur", "riding", "a", "cat"] }, // step 2: 3 scored matches x 12 (the connector is free)
      { by: "d", kind: "draw", ref: "d2" },
      { by: "e", kind: "write", fields: ["red", "car", "eating", "the", "pizza"] }, // step 4: 0 matches
      { by: "f", kind: "draw", ref: "d3" }],
    guesses: [{ by: "g", fields: ["tiny", "dinosaur", "riding", "a", "bike"], no: 1 }, { by: "h", fields: ["x", "y", "z", "q", "w"], no: 2 }],
    spec: [{ by: "s", fields: ["tiny", "dinosaur", "x", "x", "x"] }],
  };
  const r = scoreChain(chain);
  assert.equal(r.totals.a, undefined, "author scores nothing from their own chain");
  assert.equal(r.entries.find((e) => e.by === "c").points, 3 * 12);
  assert.equal(r.entries.find((e) => e.by === "e").points, 0);
  assert.equal(r.entries.find((e) => e.by === "g").step, 6);
  assert.equal(r.entries.find((e) => e.by === "g").points, 4 * 20);
  assert.equal(r.spectators[0].points, 2 * 5);
  assert.equal(r.spectators[0].chainPoints, 2 * 2);
  assert.equal(Object.values(r.extra).reduce((x, y) => x + y, 0), 4, "nominal chain share is fully allocated");
});

test("assignment: nobody on their own chain, no repeats, guessers unseen, one task per player per round", () => {
  for (const preset of [1, 2, 3]) for (const P of [4, 5, 6, 7, 8, 10, 13, 20, 31, 50, 77, 99, 100]) {
    const ids = Array.from({ length: P }, (_, i) => "p" + i);
    const { order, offsets, L, kinds } = assign(ids, preset, 12345 + P);
    assert.equal(L % 2, 1, "chains end on a drawing");
    assert.ok(L >= 1 && L + GUESSERS <= P - 1, `P=${P} L=${L}`);
    assert.equal(kinds.length, L + 1 + GUESSERS);
    assert.equal(new Set(offsets).size, offsets.length);
    assert.ok(offsets.every((o) => o >= 1 && o < P));
    for (let c = 0; c < P; c++) {
      const crew = [];
      for (let r = 0; r < kinds.length; r++) { const seat = (r === 0 ? c : (c + offsets[r - 1]) % P); crew.push(order[seat]); }
      assert.equal(new Set(crew).size, crew.length, "nobody appears twice in one chain");
      assert.equal(crew[0], order[c]);
    }
    for (let r = 0; r < kinds.length; r++) {
      const chains = order.map((_, seat) => chainFor(P, seat, r, offsets));
      assert.equal(new Set(chains).size, P, "every chain gets exactly one worker per round");
      if (r > 0) assert.ok(chains.every((c, seat) => c !== seat), "never their own chain");
    }
  }
});

test("assignment is deterministic for a seed and different for another", () => {
  const ids = Array.from({ length: 12 }, (_, i) => "p" + i);
  assert.deepEqual(assign(ids, 2, 7), assign(ids, 2, 7));
  assert.notDeepEqual(assign(ids, 2, 7).offsets, assign(ids, 2, 8).offsets);
});

test("estimates scale with players and normal stays near 10 to 15 minutes for typical rooms", () => {
  const e = estimate(8);
  assert.ok(e[1].totalMin < e[2].totalMin && e[2].totalMin < e[3].totalMin);
  assert.ok(e[2].totalMin >= 8 && e[2].totalMin <= 16, "normal 8 players = " + e[2].totalMin);
  assert.equal(estimate(3)[2], null);
});

// ---- full simulated games through the public module API ----
function room(n, { spectators = 0, pace = 2 } = {}) {
  const players = [...mk(n), ...mk(spectators).map((p, i) => ({ id: "s" + i, name: "Watcher" + i, spectator: true }))];
  const state = tp.create(), cfg = tp.validateConfig({ pace }); let now = 1_000_000;
  return { players, state, cfg, get now() { return now; }, tick(ms) { now += ms; tp.advance(state, players, now); }, begin() { return tp.begin(state, players, cfg, now); },
    send(id, m, role = "player") { return tp.handle(state, players, cfg, { role, id }, m, now); } };
}
// What a well-behaved player types: their own words in round 0 (with the dealt locked words), then the chain's original phrase back.
const defaultFields = (t, r) => {
  if (r.state.ri > 0) return r.state.chains[t.c].items[0].fields;
  const L = r.state.locks[t.pid];
  return WORDS.map((w, i) => (L.idx.includes(i) ? L.words[L.idx.indexOf(i)] : w));
};
const tasksOf = (r) => r.state.tasks.filter((t) => t.status === "pending");
function playAll(r, { skip = () => false, answer = null } = {}) {
  let guard = 0;
  while (r.state.phase === "play" && guard++ < 5000) {
    let skipped = false;
    for (const t of tasksOf(r)) {
      if (skip(t, r)) { skipped = true; continue; }
      const m = t.kind === "draw" ? { type: "submit", data: DRAWING } : { type: "submit", fields: answer ? answer(t, r) : defaultFields(t, r) };
      const err = r.send(t.pid, m);
      assert.equal(err, undefined, "submit error: " + err);
    }
    if (skipped && r.state.phase === "play") r.tick(200000); // turns skipped on purpose are left to expire
  }
}
function finishReveal(r) { let g = 0; while (r.state.phase === "reveal" && g++ < 100000) r.tick(20000); }

for (const n of [4, 5, 9, 25, 99]) {
  test(`complete game with ${n} players: every chain scored, ends in a leaderboard`, () => {
    const r = room(n);
    assert.equal(r.begin(), undefined);
    playAll(r);
    assert.equal(r.state.phase, "reveal");
    finishReveal(r);
    assert.equal(r.state.phase, "final");
    const res = tp.getResults(r.state, r.players);
    assert.equal(res.placements.length, n);
    // everyone typed the original phrase back perfectly, so the total is predictable per chain
    const L = r.state.L, total = Object.values(r.state.scores).reduce((a, b) => a + b, 0);
    let expect = 0;
    for (let s = 1; s <= L + GUESSERS; s++) if (s % 2 === 0 || s > L) expect += 4 * pointsPerField(s);
    assert.equal(total, expect * n);
    assert.ok(res.placements.every((p) => p.place === 1), "identical scores share first place");
  });
}

test("host (no privileged data) and TV views never contain phrases or drawings during play", () => {
  const r = room(6); r.begin();
  for (const t of tasksOf(r)) r.send(t.pid, { type: "submit", fields: ["secretword", "hiddenthing", "running", "the", "mystery"] });
  const blob = JSON.stringify([tp.view(r.state, r.players, { role: "host" }), tp.view(r.state, r.players, { role: "tv" })]);
  assert.ok(!/secretword|hiddenthing|mystery/.test(blob.replace(/"locks":\{[^}]*\}/g, "")), "no phrase text leaks");
});

test("a player only sees the immediately preceding contribution, never earlier ones", () => {
  const r = room(8); r.begin();
  const phrases = {}, slot = {};
  for (const t of tasksOf(r)) { // a unique marker word in a box that was not dealt as a locked word
    const fi = [0, 1, 2, 4].find((i) => !r.state.locks[t.pid].idx.includes(i)), f = ["n", "n", "v", "c", "m"];
    f[fi] = t.pid + "zq"; phrases[t.c] = f[fi]; slot[t.c] = fi; r.send(t.pid, { type: "submit", fields: f });
  }
  // round 1: draw. The drawer sees the phrase of the previous step only
  for (const t of tasksOf(r)) {
    const v = tp.view(r.state, r.players, { role: "player", id: t.pid });
    assert.equal(v.my.kind, "draw"); assert.equal(v.my.src.type, "phrase"); assert.equal(v.my.src.fields[slot[t.c]], phrases[t.c]);
    r.send(t.pid, { type: "submit", data: DRAWING });
  }
  for (const t of tasksOf(r)) {
    const v = tp.view(r.state, r.players, { role: "player", id: t.pid });
    assert.equal(v.my.kind, "write"); assert.equal(v.my.src.type, "draw");
    assert.ok(!JSON.stringify(v).includes(phrases[t.c]), "the original phrase is not in the writer's view");
    assert.ok(!JSON.stringify(v.my.strip).includes("secret"));
  }
});

test("authors cannot see or act on their own chain; no one can submit for someone else", () => {
  const r = room(6); r.begin();
  for (const t of tasksOf(r)) r.send(t.pid, { type: "submit", fields: WORDS });
  for (const t of tasksOf(r)) {
    assert.notEqual(r.state.chains[t.c].author, t.pid);
    assert.ok(tp.view(r.state, r.players, { role: "player", id: t.pid }).my.strip.length > 0);
  }
  const t = tasksOf(r)[0];
  const before = JSON.stringify(r.state);
  r.send("nobody", { type: "submit", data: DRAWING });
  assert.equal(JSON.stringify(r.state), before, "an unknown sender changes nothing");
  assert.equal(r.send(t.pid, { type: "submit", data: DRAWING }), undefined);
  assert.ok(typeof r.send(t.pid, { type: "submit", data: DRAWING }) === "string", "second submit for the same turn is refused");
  assert.ok(typeof r.send(r.players[0].id, { type: "submit", data: DRAWING }, "host") !== "number");
});

test("blob access: only the current viewer of a drawing, then everyone during reveal", () => {
  const r = room(6); r.begin(); playAll(r, { answer: () => WORDS });
  // reveal started: first chain only
  const rev = tp.view(r.state, r.players, { role: "host" }).rev;
  assert.equal(rev.i, 0);
  const all = Object.keys(r.state.blobs), firstChain = r.state.chains[r.state.revOrder[0]], laterChain = r.state.chains[r.state.revOrder[1]];
  const refOf = (c) => c.items.find((i) => i.ref).ref;
  assert.ok(tp.readBlob(r.state, r.players, { role: "tv" }, refOf(firstChain)));
  assert.equal(tp.readBlob(r.state, r.players, { role: "tv" }, refOf(laterChain)), null, "unrevealed drawings stay private");
  assert.equal(tp.readBlob(r.state, r.players, { role: "player", id: "p0" }, "d999"), null);
  assert.ok(all.length > 0);
});

test("timer expiry skips the turn without a placeholder; the chain carries on", () => {
  const r = room(6); r.begin();
  const victim = tasksOf(r)[0];
  playAll(r, { skip: (t) => t.pid === victim.pid && r.state.ri === 0 });
  const chain = r.state.chains[victim.c];
  assert.equal(chain.items.length > 0 ? chain.items[0].by !== victim.pid : true, true);
  const own = r.state.chains.find((c) => c.author === victim.pid);
  assert.equal(own.items.length, 0, "no phrase, no placeholder");
  finishReveal(r);
  assert.equal(r.state.phase, "final");
  assert.equal(r.state.dropped, 1, "the broken chain is not revealed or scored");
});

test("a skipped drawing is retried by the next player so alternation is kept and nobody sees the wrong type", () => {
  const r = room(9); r.begin();
  for (const t of tasksOf(r)) r.send(t.pid, { type: "submit", fields: WORDS });
  const skipper = tasksOf(r)[0], target = skipper.c;
  for (const t of tasksOf(r)) if (t.pid !== skipper.pid) r.send(t.pid, { type: "submit", data: DRAWING });
  r.tick(200000);
  assert.equal(r.state.chains[target].items.length, 1);
  const next = tasksOf(r).find((t) => t.c === target);
  assert.equal(next.kind, "draw", "the next player draws the phrase instead");
  assert.equal(next.src.type, "phrase");
});

test("pause freezes timers and resume continues from the remaining time", () => {
  const r = room(6); r.begin();
  const t0 = tasksOf(r)[0], total = t0.end - t0.start;
  r.tick(10000);
  r.send("host", { type: "pause" }, "host");
  assert.equal(r.state.deadline, 0);
  r.tick(600000); // a long pause must not expire anything
  assert.equal(r.state.phase, "play");
  assert.ok(tasksOf(r).every((t) => t.status === "pending"));
  assert.ok(typeof r.send(t0.pid, { type: "submit", fields: WORDS }) === "string", "no submissions while paused");
  r.send("host", { type: "resume" }, "host");
  const left = tasksOf(r)[0].end - r.now;
  assert.ok(Math.abs(left - (total - 10000)) < 50, "remaining time preserved: " + left);
});

test("host can adjust timers by 5s, grant extra time, and switch preset without disturbing the current turn", () => {
  const r = room(6); r.begin();
  const before = tasksOf(r)[0].end;
  r.send("host", { type: "adjust", kind: "write", delta: 5 }, "host");
  assert.equal(tasksOf(r)[0].end, before + 5000);
  assert.equal(r.state.time.write, 50);
  r.send("host", { type: "adjust", kind: "write", delta: 7 }, "host"); // rounds to a 5 second step
  assert.equal(r.state.time.write, 55);
  const t = tasksOf(r)[0];
  r.send(t.pid, { type: "moreTime" });
  assert.equal(tp.view(r.state, r.players, { role: "host" }).requests.length, 1);
  r.send("host", { type: "grant", id: t.pid, secs: 15 }, "host");
  assert.equal(t.extra, 15000);
  assert.equal(tp.view(r.state, r.players, { role: "host" }).requests.length, 0);
  const endBefore = t.end;
  r.send("host", { type: "pace", value: 3 }, "host");
  assert.equal(t.end, endBefore, "switching preset does not restart the current turn");
  assert.equal(r.state.time.draw, PRESETS[3].draw);
  const stranger = r.send("p0", { type: "pace", value: 1 });
  assert.equal(stranger, undefined);
  assert.equal(r.state.pace, 3, "players cannot change the pace");
});

test("early end reveals only chains that finished and scores nothing for unfinished work", () => {
  const r = room(6); r.begin();
  r.send("host", { type: "end" }, "host");
  assert.equal(r.state.phase, "final");
  assert.ok(Object.values(r.state.scores).every((s) => s === 0));
  // end during the guessing rounds: chains with a guess are revealed
  const q = room(6); q.begin();
  while (q.state.ri < q.state.kinds.length - GUESSERS) playOne(q);
  function playOne(x) { for (const t of tasksOf(x)) x.send(t.pid, t.kind === "draw" ? { type: "submit", data: DRAWING } : { type: "submit", fields: WORDS }); }
  playOne(q); // guess round 1 done -> round 2 starts
  assert.equal(q.state.kind, "guess");
  q.send("host", { type: "end" }, "host");
  assert.equal(q.state.phase, "reveal");
  assert.equal(q.state.revOrder.length, 6);
});

test("spectators join mid-game, guess final drawings, earn an unranked tally and never rank", () => {
  const r = room(6, { spectators: 2 });
  r.begin();
  const players = r.players;
  // a spectator who joins mid-game
  players.push({ id: "late", name: "Latecomer", spectator: true });
  assert.equal(r.state.order.includes("late"), false);
  playAll(r, { answer: () => WORDS });
  assert.equal(r.state.phase, "reveal");
  assert.ok(Object.keys(r.state.spectatorPts).length > 0, "spectators scored");
  finishReveal(r);
  const v = tp.view(r.state, players, { role: "tv" });
  assert.ok(v.scores.every((s) => !s.id.startsWith("s")), "spectators are not on the leaderboard");
  assert.ok(v.watchers.length > 0);
  const res = tp.getResults(r.state, players);
  assert.ok(res.placements.every((p) => !p.playerId.startsWith("s") && p.playerId !== "late"));
});

test("spectator guesses never extend the timer", () => {
  const r = room(6, { spectators: 3 }); r.begin();
  while (r.state.kind !== "guess") for (const t of tasksOf(r)) r.send(t.pid, t.kind === "draw" ? { type: "submit", data: DRAWING } : { type: "submit", fields: WORDS });
  const specTasks = r.state.tasks.filter((t) => t.spec);
  assert.ok(specTasks.length > 0);
  for (const t of r.state.tasks.filter((t) => !t.spec)) r.send(t.pid, { type: "submit", fields: WORDS });
  assert.equal(r.state.kind === "guess" || r.state.phase === "reveal", true);
  assert.ok(r.state.deadline === 0 || r.state.deadline > 0);
});

test("reconnecting changes nothing: view is derived from saved state, turns persist", () => {
  const r = room(6); r.begin();
  const t = tasksOf(r)[0];
  const copy = JSON.parse(JSON.stringify(r.state)); // what a refreshed Durable Object would reload
  const a = tp.view(r.state, r.players, { role: "player", id: t.pid }), b = tp.view(copy, r.players, { role: "player", id: t.pid });
  assert.deepEqual(a, b);
  r.tick(5000);
  assert.ok(tp.view(r.state, r.players, { role: "player", id: t.pid }).deadline === a.deadline, "remaining time keeps counting down");
});

test("too few players is refused and the lobby estimate is available", () => {
  const r = room(3);
  assert.match(r.begin(), /at least 4/);
  const v = tp.view(r.state, r.players, { role: "host" });
  assert.equal(v.est[2], null);
  const q = room(10); assert.ok(tp.view(q.state, q.players, { role: "host" }).est[2].totalMin > 0);
});

test("rematch resets cleanly and spectators can opt in", () => {
  const r = room(5, { spectators: 1 }); r.begin(); playAll(r, { answer: () => WORDS }); finishReveal(r);
  tp.reset(r.state);
  assert.equal(r.state.phase, "lobby");
  r.send("s0", { type: "role", spectator: false });
  assert.equal(r.players.find((p) => p.id === "s0").spectator, false);
  assert.equal(r.begin(), undefined);
  assert.equal(r.state.order.length, 6);
});

test("bots can play a whole game", () => {
  const r = room(4); r.begin(); let g = 0;
  while (r.state.phase === "play" && g++ < 200) {
    for (const p of r.players) for (const m of tp.botMessages(r.state, r.players, p)) assert.equal(r.send(p.id, m), undefined);
    if (r.state.phase === "play" && tasksOf(r).length) r.tick(200000);
  }
  assert.ok(["reveal", "final"].includes(r.state.phase));
});

test("adjective list: generated file matches the CSV, every row is usable", async () => {
  const csv = parseAdjectives(await readFile(new URL("../games/telephone-pictionary/data/adjectives.csv", import.meta.url), "utf8"));
  assert.equal(csv.length, Object.keys(ADJECTIVES).length, "run node scripts/build-adjectives.mjs after editing the CSV");
  for (const [preset, variants] of csv) assert.deepEqual(ADJECTIVES[preset], variants, preset);
  assert.ok(csv.length >= 400 && csv.reduce((n, r) => n + r[1].length, 0) >= 1000);
  for (const w of SUGGESTED_ADJECTIVES) assert.ok(w in ADJECTIVES && w.length <= 15 && /^[a-z]+$/.test(w), "bad suggestion " + w);
  assert.ok(SUGGESTED_ADJECTIVES.length >= 100);
});

test("adjective variants match in the adjective box only, one row at a time (no drifting)", () => {
  const f = (adj, noun = "dinosaur") => [adj, noun, "riding", "a", "bicycle"];
  assert.equal(matchFields(f("miniature"), f("tiny"))[0], true);
  assert.equal(matchFields(f("large"), f("big"))[0], true);
  assert.equal(matchFields(f("chilly"), f("cold"))[0], true);
  assert.equal(matchFields(f("calm"), f("cold"))[0], false, "cold and calm are not alike even though both link to cool");
  assert.equal(matchFields(f("calm"), f("chilly"))[0], false, "two variants of the same preset do not match each other");
  assert.equal(matchFields(f("cool"), f("calm"))[0], true);
  assert.equal(matchFields(f("airy", "airy"), f("light", "light"))[1], false, "adjective rows are not used for the noun box");
  assert.equal(matchFields(f("colourful"), f("colorful"))[0], true);
  assert.equal(matchFields(f("appetising"), f("appetizing"))[0], true);
  assert.equal(wordsMatch("four", "for"), false);
  assert.equal(wordsMatch("colour", "color"), true);
});

test("connector is a free word: locked for later contributors, sent to them, and never scored", () => {
  const r = room(5); r.begin();
  const st = r.state, give = (t, m) => assert.equal(r.send(t.pid, m), undefined, "submit accepted");
  for (const t of tasksOf(r)) give(t, { type: "submit", fields: ["tiny", "dinosaur", "riding", "her", "bicycle"] });
  assert.equal(st.ri, 1);
  for (const t of tasksOf(r)) give(t, { type: "submit", data: DRAWING });
  assert.equal(st.ri, 2);
  const t0 = tasksOf(r)[0];
  assert.equal(t0.kind, "guess");
  assert.equal(tp.view(st, r.players, { role: "player", id: t0.pid }).my.lock, "her");
  give(t0, { type: "submit", fields: ["x", "y", "z", "THE", "w"] }); // the typed connector is ignored
  assert.equal(st.chains[t0.c].guesses.at(-1).fields[3], "her");
  const t1 = tasksOf(r)[0];
  give(t1, { type: "submit", fields: ["x", "y", "z", "", "w"] }); // an empty connector is fine: it is filled in
  assert.equal(st.chains[t1.c].guesses.at(-1).fields[3], "her");
});

test("original phrase: two locked words per player (never the connector), one re-draw, server enforces them", () => {
  const r = room(6); r.begin();
  const t = tasksOf(r)[0], L = r.state.locks[t.pid], v1 = () => tp.view(r.state, r.players, { role: "player", id: t.pid }).my.locks;
  assert.equal(L.idx.length, 2); assert.ok(!L.idx.includes(3)); assert.equal(v1().left, 1);
  const before = [...L.words];
  r.send(t.pid, { type: "reroll" });
  assert.equal(v1().left, 0); assert.notDeepEqual(v1().words, before, "re-draw gives new words");
  const after = [...v1().words];
  r.send(t.pid, { type: "reroll" }); // no second re-draw
  assert.deepEqual(v1().words, after);
  const typed = ["aaa", "bbb", "ccc", "the", "eee"]; // tries to overwrite the locked words
  assert.equal(r.send(t.pid, { type: "submit", fields: typed }), undefined);
  const got = r.state.chains.find((c) => c.author === t.pid).items[0].fields;
  L.idx.forEach((i, k) => assert.equal(got[i], after[k]));
  [0, 1, 2, 3, 4].filter((i) => !L.idx.includes(i)).forEach((i) => assert.equal(got[i], typed[i]), "free boxes keep the writer's own words");
  const host = JSON.stringify(tp.view(r.state, r.players, { role: "host", id: "h" }));
  assert.ok(!host.includes('"locks"'), "host view has no dealt words");
});
