import test from "node:test";
import assert from "node:assert/strict";
import * as mm from "../games/munch-mob.js";
import { validateGameModule } from "../games/contract.js";
import { room, play, allViews } from "./party-harness.js";

test("munch-mob satisfies the platform contract", () => assert.ok(validateGameModule(mm)));

test("munch-mob: the maze is sealed, rectangular and every pellet and spawn is reachable", () => {
  assert.ok(mm.MAZE.every((r) => r.length === mm.COLS));
  assert.ok([...mm.MAZE[0]].every((c) => c === "#") && [...mm.MAZE[mm.ROWS - 1]].every((c) => c === "#"));
  assert.ok(mm.MAZE.every((r) => r[0] === "#" && r[mm.COLS - 1] === "#"));
  const seen = new Set(["1,1"]), q = [[1, 1]];
  while (q.length) { const [x, y] = q.shift(); for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) { const k = x + dx + "," + (y + dy); if (mm.MAZE[y + dy][x + dx] !== "#" && !seen.has(k)) { seen.add(k); q.push([x + dx, y + dy]); } } }
  mm.MAZE.forEach((r, y) => [...r].forEach((c, x) => { if (c !== "#") assert.ok(seen.has(x + "," + y), `unreachable open cell ${x},${y}`); }));
  for (const [x, y] of [[1, 1], [13, 1], [1, 9], [13, 9], [1, 3], [13, 3], [1, 7], [13, 7], [7, 5], [7, 3], [7, 7], [7, 9]]) assert.notEqual(mm.MAZE[y][x], "#", `spawn ${x},${y}`);
});

for (const n of [2, 3, 5, 8]) {
  test(`munch-mob: complete game with ${n} players, ghosts and bots stay legal`, () => {
    const r = room(mm, n, { minutes: 1 });
    assert.equal(r.begin(), undefined);
    let beats = 0;
    play(r, { onStep: (rr) => {
      const st = rr.state; if (st.phase !== "play") return; beats++;
      for (const id of st.ids) { const p = st.pl[id]; assert.ok(mm.MAZE[p.y][p.x] !== "#", "player inside a wall"); assert.ok(st.scores[id] >= 0); }
      for (const g of st.ghosts) assert.ok(mm.MAZE[g.y][g.x] !== "#", "ghost inside a wall");
      if (beats % 20 === 0) allViews(rr);
    } });
    assert.equal(r.state.phase, "final");
    assert.equal(r.state.beat, 100);
    assert.equal(mm.getResults(r.state).placements.length, n);
    assert.ok(Object.values(r.state.scores).some((s) => s > 0), "bots score points");
  });
}

test("munch-mob: steering, pellets, walls and views", () => {
  const r = room(mm, 3, { minutes: 1 });
  r.players.forEach((p) => (p.bot = false)); // humans: they only move when told to
  r.begin(); const st = r.state;
  assert.equal(st.phase, "ready");
  assert.match(r.send("p0", { type: "dir", d: 9 }), /direction/);
  assert.equal(r.send("p0", { type: "dir", d: 1 }), undefined);
  r.tick(); assert.equal(st.phase, "play");
  const p = st.pl.p0; assert.deepEqual([p.x, p.y], [1, 1]);
  const start = st.left;
  r.tick(); assert.deepEqual([p.x, p.y], [2, 1], "moved one square right");
  assert.equal(st.scores.p0, 10); assert.equal(st.left, start - 1);
  assert.equal(st.grid[1][1], ".", "a pellet under a spawn square stays until somebody walks over it");
  assert.equal(st.grid[1][2], " ", "pellet eaten");
  r.send("p0", { type: "dir", d: 0 }); r.tick(); // up is a wall: keeps going right
  assert.deepEqual([p.x, p.y], [3, 1]);
  // stuck against a wall: stops
  for (let i = 0; i < 6; i++) r.tick();
  assert.equal(p.x, 6, "stopped at the wall in front of the centre divider");
  // another player never moves without input
  assert.deepEqual([st.pl.p1.x, st.pl.p1.y], [13, 1]);
  const v = r.view("p0"); assert.equal(v.cols, 15); assert.equal(v.players.length, 3); assert.equal(v.grid.length, 11);
  assert.ok(JSON.stringify(r.view("none", "tv")).length < 3000, "views stay small");
  assert.equal(r.send("host", { type: "end" }, "host"), undefined); assert.equal(st.phase, "final");
});

test("munch-mob: power pellet frightens ghosts; eating one scores; getting caught costs points and respawns", () => {
  const r = room(mm, 2, { minutes: 1 }); r.players.forEach((p) => (p.bot = false)); r.begin(); const st = r.state; r.tick();
  // eat a power pellet: put p0 next to the one at (1,1) -> it starts on (1,1) whose pellet is removed, so use (13,1) from p1's spawn
  st.pl.p1.x = 10; st.pl.p1.y = 1; st.pl.p1.d = 1; st.pl.p1.want = 1;
  st.ghosts.forEach((g) => { g.x = 7; g.y = 7; g.hold = 99; });
  r.tick();
  assert.ok(st.ghosts.every((g) => g.f > 0), "ghosts frightened");
  assert.equal(st.scores.p1, 50);
  // ghost sits on p0 -> frightened ghost is eaten
  st.pl.p0.x = 3; st.pl.p0.y = 3; st.pl.p0.d = -1; st.pl.p0.want = -1;
  st.ghosts[0].x = 3; st.ghosts[0].y = 3; st.ghosts[0].hold = 99;
  const before = st.scores.p0; r.tick();
  assert.equal(st.scores.p0, before + 200); assert.equal(st.ghosts[0].x, st.ghosts[0].sx);
  // calm ghost catches a player
  st.ghosts.forEach((g) => { g.f = 0; });
  st.pl.p0.x = 5; st.pl.p0.y = 3; st.pl.p0.inv = 0; st.scores.p0 = 120;
  st.ghosts[1].x = 5; st.ghosts[1].y = 3; st.ghosts[1].hold = 99;
  r.tick();
  assert.equal(st.pl.p0.alive, false); assert.equal(st.scores.p0, 70);
  for (let i = 0; i < 6; i++) r.tick();
  assert.equal(st.pl.p0.alive, true); assert.ok(st.pl.p0.inv > 0, "respawn protection");
  assert.deepEqual([st.pl.p0.x, st.pl.p0.y], [1, 1]);
});

test("munch-mob: pellets refill when the maze is cleared; player limits; rematch", () => {
  assert.match(room(mm, 1).begin(), /at least 2/);
  assert.match(room(mm, 9).begin(), /up to 8/);
  const r = room(mm, 2, { minutes: 1 }); r.begin(); const st = r.state; r.tick();
  for (let y = 0; y < mm.ROWS; y++) st.grid[y] = st.grid[y].replace(/[.o]/g, " ");
  st.left = 1; st.grid[3] = st.grid[3].slice(0, 2) + "." + st.grid[3].slice(3);
  st.pl.p0.x = 1; st.pl.p0.y = 3; st.pl.p0.want = 1; st.ghosts.forEach((g) => { g.hold = 99; });
  r.tick();
  assert.ok(st.left > 50, "maze refilled");
  mm.reset(st); assert.equal(r.begin(), undefined);
});
