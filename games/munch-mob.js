// Munch Mob: a step-based maze chase. Every beat (about 0.6 s) each munchier moves one square in the direction it last
// chose, ghosts move, and the server resolves pellets and collisions. Bots are driven inside advance().
import { isActive, makeRng, liveIds, nameOf, finalScores, results, addScore, baseView, newBotName, BOT_NAMES } from "./party-kit/kit.js";

export const MIN_PLAYERS = 2, MAX_PLAYERS = 8;
export const BEAT_MS = 600, READY_MS = 5000;
const FRIGHT = 14, RESPAWN = 5, INVULN = 8;
export const MAZE = [
  "###############",
  "#..o...#...o..#",
  "#.###.#.#.###.#",
  "#.............#",
  "#.###.#.#.###.#",
  "#.....#.#.....#",
  "#.###.#.#.###.#",
  "#.............#",
  "#.###.#.#.###.#",
  "#..o..#.#..o..#",
  "###############",
];
export const COLS = MAZE[0].length, ROWS = MAZE.length;
const SPAWNS = [[1, 1], [13, 1], [1, 9], [13, 9], [1, 3], [13, 3], [1, 7], [13, 7]];
const GHOST_SPAWNS = [[7, 5], [7, 3], [7, 7], [7, 9]];
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // up, right, down, left

export const manifest = {
  id: "munch-mob", version: "1.0.0", contractVersion: 1,
  name: "Munch Mob",
  blurb: "Gobble pellets in a maze, dodge the ghosts and chomp them when the big pellets glow. Most points wins.",
  minPlayers: MIN_PLAYERS, maxPlayers: MAX_PLAYERS, capacity: MAX_PLAYERS + 1,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "minutes", label: "Minutes", def: 2, min: 1, max: 3, step: 1 }],
};
export function validateConfig(config = {}) {
  const minutes = Number(config.minutes ?? 2);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 3) throw new RangeError("minutes must be 1 to 3");
  return { minutes };
}
export function create() {
  return { phase: "lobby", ri: 0, deadline: 0, start: 0, ids: [], beat: 0, total: 200, grid: [], pl: {}, ghosts: [], left: 0, rn: 1, scores: {} };
}
export function reset(state) { Object.assign(state, create()); }
function setPhase(state, phase, ms, now) { state.phase = phase; state.ri++; state.start = now; state.deadline = ms ? now + ms : 0; }
function rnd(state) { const a = (state.rn = (state.rn + 0x6d2b79f5) >>> 0); let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const open = (state, x, y) => y >= 0 && y < ROWS && x >= 0 && x < COLS && state.grid[y][x] !== "#";
function setCell(state, x, y, ch) { const r = state.grid[y]; state.grid[y] = r.slice(0, x) + ch + r.slice(x + 1); }
function fillPellets(state) {
  state.grid = MAZE.map((r) => r.replace(/[o.]/g, (c) => c)); state.left = 0;
  for (const r of state.grid) for (const c of r) if (c === "." || c === "o") state.left++;
}

export function begin(state, players, config, now) {
  const active = players.filter(isActive);
  if (active.length < MIN_PLAYERS) return "Munch Mob needs at least " + MIN_PLAYERS + " players";
  if (active.length > MAX_PLAYERS) return "Munch Mob takes up to " + MAX_PLAYERS + " players";
  Object.assign(state, create());
  state.rn = (now >>> 0) || 1;
  state.ids = active.map((p) => p.id);
  state.total = Math.round((config.minutes * 60000) / BEAT_MS);
  state.ids.forEach((id, i) => { const [x, y] = SPAWNS[i]; state.pl[id] = { x, y, sx: x, sy: y, d: -1, want: -1, alive: true, respawn: 0, inv: 0 }; state.scores[id] = 0; });
  const ng = Math.min(4, 2 + Math.floor(state.ids.length / 3));
  state.ghosts = GHOST_SPAWNS.slice(0, ng).map(([x, y]) => ({ x, y, sx: x, sy: y, d: -1, f: 0, hold: 0 }));
  fillPellets(state);
  setPhase(state, "ready", READY_MS, now);
}

const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const targets = (state) => state.ids.map((id) => state.pl[id]).filter((p) => p.alive);

function botDir(state, id) {
  const p = state.pl[id];
  if (!p.alive) return -1;
  const danger = new Set();
  for (const g of state.ghosts) if (g.f < 4) { danger.add(g.x + "," + g.y); for (const [dx, dy] of DIRS) danger.add(g.x + dx + "," + (g.y + dy)); }
  const prey = new Set(state.ghosts.filter((g) => g.f >= 5).map((g) => g.x + "," + g.y));
  if (rnd(state) < 0.08) { const o = DIRS.map((_, d) => d).filter((d) => open(state, p.x + DIRS[d][0], p.y + DIRS[d][1])); if (o.length) return o[Math.floor(rnd(state) * o.length)]; }
  const seen = new Set([p.x + "," + p.y]), q = [];
  for (let d = 0; d < 4; d++) { const x = p.x + DIRS[d][0], y = p.y + DIRS[d][1], k = x + "," + y; if (open(state, x, y) && !danger.has(k)) { seen.add(k); q.push([x, y, d]); } }
  while (q.length) {
    const [x, y, d] = q.shift(), c = state.grid[y][x];
    if (c === "." || c === "o" || prey.has(x + "," + y)) return d;
    for (const [dx, dy] of DIRS) { const nx = x + dx, ny = y + dy, k = nx + "," + ny; if (open(state, nx, ny) && !seen.has(k) && !danger.has(k)) { seen.add(k); q.push([nx, ny, d]); } }
  }
  // boxed in: step to whichever neighbour is farthest from the closest ghost
  let best = -1, bd = -1;
  for (let d = 0; d < 4; d++) { const x = p.x + DIRS[d][0], y = p.y + DIRS[d][1]; if (!open(state, x, y)) continue; const m = Math.min(...state.ghosts.map((g) => Math.abs(g.x - x) + Math.abs(g.y - y))); if (m > bd) { bd = m; best = d; } }
  return best;
}

function ghostMove(state, g) {
  if (g.hold > 0) { g.hold--; return; }
  if (g.f > 0) { g.f--; if (g.f % 2 === 1) return; } // frightened ghosts are slow
  const opts = [];
  for (let d = 0; d < 4; d++) if (open(state, g.x + DIRS[d][0], g.y + DIRS[d][1])) opts.push(d);
  if (!opts.length) return;
  const noBack = opts.filter((d) => g.d < 0 || d !== (g.d + 2) % 4);
  const cand = noBack.length ? noBack : opts;
  const prey = targets(state);
  let d;
  if (!prey.length || rnd(state) < (g.f > 0 ? 0.25 : 0.3)) d = cand[Math.floor(rnd(state) * cand.length)];
  else {
    const near = prey.reduce((a, b) => (dist(g, b) < dist(g, a) ? b : a));
    const score = (dd) => dist({ x: g.x + DIRS[dd][0], y: g.y + DIRS[dd][1] }, near);
    const sign = g.f > 0 ? -1 : 1;
    const best = Math.min(...cand.map((dd) => sign * score(dd)));
    const ties = cand.filter((dd) => sign * score(dd) === best);
    d = ties[Math.floor(rnd(state) * ties.length)];
  }
  g.d = d; g.x += DIRS[d][0]; g.y += DIRS[d][1];
}

function step(state, players) {
  const prevP = {}, prevG = state.ghosts.map((g) => ({ x: g.x, y: g.y }));
  for (const id of state.ids) {
    const p = state.pl[id];
    prevP[id] = { x: p.x, y: p.y };
    if (!p.alive) { if (--p.respawn <= 0) { p.alive = true; p.respawn = 0; p.x = p.sx; p.y = p.sy; p.d = -1; p.want = -1; p.inv = INVULN; prevP[id] = { x: p.x, y: p.y }; } continue; }
    if (p.inv > 0) p.inv--;
    if (players.find((x) => x.id === id)?.bot) p.want = botDir(state, id);
    const can = (d) => d >= 0 && open(state, p.x + DIRS[d][0], p.y + DIRS[d][1]);
    if (can(p.want)) p.d = p.want; else if (!can(p.d)) p.d = -1;
    if (p.d >= 0) { p.x += DIRS[p.d][0]; p.y += DIRS[p.d][1]; }
    const c = p.d >= 0 ? state.grid[p.y][p.x] : " ";
    if (c === "." || c === "o") {
      addScore(state, id, c === "o" ? 50 : 10); setCell(state, p.x, p.y, " "); state.left--;
      if (c === "o") for (const g of state.ghosts) g.f = FRIGHT;
    }
  }
  for (const g of state.ghosts) ghostMove(state, g);
  state.ghosts.forEach((g, gi) => {
    for (const id of state.ids) {
      const p = state.pl[id];
      if (!p.alive) continue;
      const same = g.x === p.x && g.y === p.y, swap = g.x === prevP[id].x && g.y === prevP[id].y && prevG[gi].x === p.x && prevG[gi].y === p.y;
      if (!same && !swap) continue;
      if (g.f > 0) { addScore(state, id, 200); g.x = g.sx; g.y = g.sy; g.f = 0; g.d = -1; g.hold = 4; }
      else if (p.inv === 0) { state.scores[id] = Math.max(0, (state.scores[id] || 0) - 50); p.alive = false; p.respawn = RESPAWN; p.d = -1; p.want = -1; }
    }
  });
  if (state.left <= 0) { fillPellets(state); }
}

export function advance(state, players, now) {
  if (state.phase === "ready") { setPhase(state, "play", BEAT_MS, now); return; }
  if (state.phase !== "play") return;
  step(state, players);
  state.beat++;
  if (state.beat >= state.total) setPhase(state, "final", 0, now);
  else state.deadline = now + BEAT_MS;
}

export function handle(state, players, config, me, m, now) {
  if (me.role === "host") {
    if (m.type === "skip" && state.phase === "ready") advance(state, players, now);
    else if (m.type === "end" && !["lobby", "final"].includes(state.phase)) setPhase(state, "final", 0, now);
    return;
  }
  if (me.role !== "player" || !state.ids.includes(me.id)) return;
  if (m.type === "dir" && ["ready", "play"].includes(state.phase)) {
    const d = Number(m.d);
    if (!Number.isInteger(d) || d < 0 || d > 3) return "Pick a direction";
    state.pl[me.id].want = d;
  }
}

export function view(state, players, me) {
  const out = baseView(state);
  if (state.phase === "lobby") { out.counts = { players: players.filter(isActive).length, min: MIN_PLAYERS }; return out; }
  out.beat = state.beat; out.total = state.total; out.left = Math.max(0, Math.ceil(((state.total - state.beat) * BEAT_MS) / 1000));
  out.cols = COLS; out.rows = ROWS; out.you = me.id || null; out.isPlayer = state.ids.includes(me.id);
  if (state.phase === "final") { out.scores = finalScores(state, players); return out; }
  out.grid = state.grid;
  out.fright = state.ghosts.some((g) => g.f > 0);
  out.players = state.ids.map((id, i) => { const p = state.pl[id]; return { id, name: nameOf(players, id), ci: i, x: p.x, y: p.y, d: p.d, alive: p.alive, inv: p.inv, score: state.scores[id] || 0 }; });
  out.ghosts = state.ghosts.map((g, i) => ({ x: g.x, y: g.y, f: g.f, i }));
  return out;
}
export const getResults = (state) => results(state);

export function createBot(players, id) { return { player: { id, token: "", bot: true, name: newBotName(players, BOT_NAMES) } }; }
export const botMessages = () => []; // bots are steered inside advance()
