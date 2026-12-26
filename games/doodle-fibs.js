// Doodle Fibs: players draw a secret prompt. For each drawing everyone else writes a fake title, then everyone tries to
// spot the real one. Drawings are vector JSON kept as separate blobs and only sent to clients on request.
import { isActive, secs, makeRng, shuffled, cleanText, liveIds, nameOf, finalScores, results, addScore, baseView, newBotName, BOT_NAMES } from "./party-kit/kit.js";
import { cleanDrawing } from "./party-kit/drawing.js";
import { PROMPTS, FIBS } from "./doodle-fibs/prompts.js";

export const MIN_PLAYERS = 3, MAX_DRAWERS = 5;
const DRAW_MS = secs(90), FIB_MS = secs(45), PICK_MS = secs(25), REVEAL_MS = secs(9);
const REAL_PTS = 300, FOOL_PTS = 150, DRAWER_PTS = 100;

export const manifest = {
  id: "doodle-fibs", version: "1.0.0", contractVersion: 1,
  name: "Doodle Fibs",
  blurb: "Draw a secret prompt, then write fake titles for everyone's doodles and try to spot the real one.",
  minPlayers: MIN_PLAYERS, maxPlayers: 12, capacity: 13,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "rounds", label: "Rounds", def: 2, min: 1, max: 4, step: 1 }],
};
export function validateConfig(config = {}) {
  const rounds = Number(config.rounds ?? 2);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 4) throw new RangeError("rounds must be 1 to 4");
  return { rounds };
}
export function create() {
  return { phase: "lobby", ri: 0, round: 0, rounds: 2, deadline: 0, start: 0, ids: [], order: [], ptr: 0, prompts: [], seed: 1, drawers: [], prompt: {}, subs: {}, drawings: [], cur: 0, fibs: {}, picks: {}, options: [], blobs: {}, blobN: 0, scores: {}, last: null };
}
export function reset(state) { Object.assign(state, create()); }
function setPhase(state, phase, ms, now) { state.phase = phase; state.ri++; state.start = now; state.deadline = ms ? now + ms : 0; }
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

export function begin(state, players, config, now) {
  const active = players.filter(isActive);
  if (active.length < MIN_PLAYERS) return "Doodle Fibs needs at least " + MIN_PLAYERS + " players";
  Object.assign(state, create());
  state.seed = (now >>> 0) || 1;
  const rng = makeRng(state.seed);
  state.rounds = config.rounds;
  state.ids = active.map((p) => p.id);
  state.order = shuffled(state.ids, rng);
  state.prompts = shuffled(PROMPTS, rng);
  for (const id of state.ids) state.scores[id] = 0;
  startRound(state, 1, now);
}
function startRound(state, round, now) {
  state.round = round;
  const P = state.order.length, D = Math.min(P, MAX_DRAWERS);
  state.drawers = []; state.prompt = {};
  for (let k = 0; k < D; k++) {
    const id = state.order[(state.ptr + k) % P];
    state.drawers.push(id);
    state.prompt[id] = state.prompts[((round - 1) * MAX_DRAWERS + k) % state.prompts.length];
  }
  state.ptr = (state.ptr + D) % P;
  state.subs = {}; state.drawings = []; state.cur = 0; state.fibs = {}; state.picks = {}; state.options = []; state.last = null;
  state.blobs = {};
  setPhase(state, "draw", DRAW_MS, now);
}
const endRoundOrGame = (state, now) => { if (state.round >= state.rounds) setPhase(state, "final", 0, now); else startRound(state, state.round + 1, now); };

function startDrawings(state, now) {
  state.drawings = state.drawers.filter((id) => state.subs[id]).map((id) => ({ by: id, prompt: state.prompt[id], ref: state.subs[id] }));
  state.cur = 0;
  if (!state.drawings.length) return endRoundOrGame(state, now);
  startFib(state, now);
}
function startFib(state, now) { state.fibs = {}; state.picks = {}; state.options = []; state.last = null; setPhase(state, "fib", FIB_MS, now); }
const cur = (state) => state.drawings[state.cur];
const guessers = (state, players) => liveIds(state, players).filter((id) => id !== cur(state).by);

function buildOptions(state, now) {
  const d = cur(state), rng = makeRng(state.seed + state.round * 131 + state.cur * 7);
  const opts = [{ text: d.prompt, real: true, authors: [] }];
  for (const id of state.ids) {
    const t = state.fibs[id]; if (!t) continue;
    const dup = opts.find((o) => !o.real && norm(o.text) === norm(t));
    if (dup) dup.authors.push(id); else opts.push({ text: t, real: false, authors: [id] });
  }
  state.options = shuffled(opts, rng);
}
function conclude(state, players, now) {
  const d = cur(state), pts = {}, give = (id, n) => { pts[id] = (pts[id] || 0) + n; };
  const rows = state.options.map((o, i) => ({ text: o.text, real: o.real, by: o.authors, picked: Object.entries(state.picks).filter(([, p]) => p === i).map(([id]) => id) }));
  for (const r of rows) {
    if (r.real) for (const id of r.picked) { give(id, REAL_PTS); give(d.by, DRAWER_PTS); }
    else for (const a of r.by) for (const id of r.picked) if (id !== a) give(a, FOOL_PTS);
  }
  for (const [id, n] of Object.entries(pts)) addScore(state, id, n);
  state.last = {
    prompt: d.prompt, drawer: nameOf(players, d.by), ref: d.ref, n: state.cur + 1, total: state.drawings.length,
    options: rows.map((r) => ({ text: r.text, real: r.real, by: r.by.map((id) => nameOf(players, id)), picked: r.picked.map((id) => nameOf(players, id)) })),
    points: Object.entries(pts).map(([id, n]) => ({ name: nameOf(players, id), pts: n })).sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name)),
  };
  setPhase(state, "reveal", REVEAL_MS, now);
}

export function advance(state, players, now) {
  if (state.phase === "draw") startDrawings(state, now);
  else if (state.phase === "fib") { buildOptions(state, now); if (state.options.length < 2) conclude(state, players, now); else setPhase(state, "pick", PICK_MS, now); }
  else if (state.phase === "pick") conclude(state, players, now);
  else if (state.phase === "reveal") {
    if (state.cur + 1 < state.drawings.length) { state.cur++; startFib(state, now); } else endRoundOrGame(state, now);
  }
}

export function handle(state, players, config, me, m, now) {
  if (me.role === "host") {
    if (m.type === "skip" && ["draw", "fib", "pick", "reveal"].includes(state.phase)) advance(state, players, now);
    else if (m.type === "end" && !["lobby", "final"].includes(state.phase)) setPhase(state, "final", 0, now);
    return;
  }
  if (me.role !== "player" || !state.ids.includes(me.id)) return;
  if (m.type === "draw" && state.phase === "draw") {
    if (!state.drawers.includes(me.id)) return "You are not drawing this round";
    if (state.subs[me.id]) return "You already handed in your drawing";
    const r = cleanDrawing(m.data);
    if (r.error) return r.error;
    const ref = "d" + ++state.blobN;
    state.blobs[ref] = r.data; state.subs[me.id] = ref;
    if (liveIds(state, players).filter((id) => state.drawers.includes(id)).every((id) => state.subs[id])) advance(state, players, now);
  } else if (m.type === "fib" && state.phase === "fib") {
    if (me.id === cur(state).by) return "This is your drawing. Sit back and watch";
    if (state.fibs[me.id]) return "You already wrote your fib";
    const t = cleanText(m.text, 40);
    if (!t) return "Write a fake title first";
    if (norm(t) === norm(cur(state).prompt)) return "Too close to the real title. Try another fib";
    state.fibs[me.id] = t;
    if (guessers(state, players).every((id) => state.fibs[id])) advance(state, players, now);
  } else if (m.type === "pick" && state.phase === "pick") {
    if (me.id === cur(state).by) return "This is your drawing. Sit back and watch";
    if (me.id in state.picks) return "You already picked";
    const i = Number(m.i);
    if (!Number.isInteger(i) || !state.options[i]) return "Pick one of the titles";
    if (state.options[i].authors.includes(me.id)) return "That is your own fib. Pick another";
    state.picks[me.id] = i;
    if (guessers(state, players).every((id) => id in state.picks)) advance(state, players, now);
  }
}

export function view(state, players, me) {
  const out = baseView(state);
  if (state.phase === "lobby") { out.counts = { players: players.filter(isActive).length, min: MIN_PLAYERS }; return out; }
  out.rounds = state.rounds; out.round = state.round; out.you = me.id || null;
  const L = liveIds(state, players), hostish = me.role === "host" || me.role === "tv";
  if (state.phase === "draw") {
    const dl = L.filter((id) => state.drawers.includes(id));
    out.progress = { done: dl.filter((id) => state.subs[id]).length, total: dl.length };
    if (hostish) out.waiting = dl.filter((id) => !state.subs[id]).map((id) => nameOf(players, id));
    out.isDrawer = state.drawers.includes(me.id);
    if (out.isDrawer) out.mine = { prompt: state.prompt[me.id], done: !!state.subs[me.id] };
    out.drawerNames = state.drawers.map((id) => nameOf(players, id));
  } else if (["fib", "pick"].includes(state.phase)) {
    const d = cur(state), gl = L.filter((id) => id !== d.by);
    out.drawing = { ref: d.ref, n: state.cur + 1, total: state.drawings.length, drawer: nameOf(players, d.by) };
    out.isDrawer = me.id === d.by;
    const bag = state.phase === "fib" ? state.fibs : state.picks;
    out.progress = { done: gl.filter((id) => id in bag).length, total: gl.length };
    if (hostish) out.waiting = gl.filter((id) => !(id in bag)).map((id) => nameOf(players, id));
    if (state.phase === "fib") out.mine = state.fibs[me.id] || null;
    else { out.options = state.options.map((o, i) => ({ i, text: o.text, own: o.authors.includes(me.id) })); out.mine = state.picks[me.id] ?? null; }
  } else if (state.phase === "reveal") { out.last = state.last; out.drawing = { ref: state.last.ref, n: state.last.n, total: state.last.total, drawer: state.last.drawer }; }
  else if (state.phase === "final") out.scores = finalScores(state, players);
  return out;
}
export const getResults = (state) => results(state);

// A drawing may only be fetched while it is the one on screen.
export function readBlob(state, players, me, id) {
  const data = state.blobs[id];
  if (!data || !["fib", "pick", "reveal"].includes(state.phase)) return null;
  return cur(state)?.ref === id ? data : null;
}

export function createBot(players, id) { return { player: { id, token: "", bot: true, name: newBotName(players, BOT_NAMES) } }; }
function botDoodle() {
  const r = (n) => Math.floor(Math.random() * n), strokes = [];
  for (let k = 0; k < 3; k++) { const s = [r(8), 6 + r(10), 100 + r(600), 100 + r(400)]; for (let i = 0; i < 6; i++) s.push(100 + r(600), 100 + r(400)); strokes.push(s); }
  return JSON.stringify({ w: 800, h: 600, s: strokes });
}
export function botMessages(state, players, bot) {
  if (!state.ids.includes(bot.id)) return [];
  if (state.phase === "draw" && state.drawers.includes(bot.id) && !state.subs[bot.id]) return [{ type: "draw", data: botDoodle() }];
  if (state.phase === "fib" && bot.id !== cur(state).by && !state.fibs[bot.id]) return [{ type: "fib", text: FIBS[Math.floor(Math.random() * FIBS.length)] }];
  if (state.phase === "pick" && bot.id !== cur(state).by && !(bot.id in state.picks)) {
    const ok = state.options.map((o, i) => i).filter((i) => !state.options[i].authors.includes(bot.id));
    return ok.length ? [{ type: "pick", i: ok[Math.floor(Math.random() * ok.length)] }] : [];
  }
  return [];
}
export const botDelay = () => 800 + Math.random() * 3000;
