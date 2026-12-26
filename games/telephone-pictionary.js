// Telephone Pictionary: every player writes a five-word phrase, then the chains pass it around as alternating drawings
// and written guesses. Rounds run in lock-step: in each round every player works on exactly one chain. All rules and
// scoring live on the server; clients only ever receive what the viewer is allowed to see.
import { makeRng, shuffled } from "./telephone-pictionary/rng.js";
import { FIELD_LABELS, VOCAB } from "./telephone-pictionary/vocab.js";
import { cleanFields, suggest, suggestOne, phraseText } from "./telephone-pictionary/phrase.js";
import { cleanDrawing } from "./telephone-pictionary/drawing.js";
import { PRESETS, GUESSERS, MIN_PLAYERS, revealItem, revealSummary, assign, chainFor, estimate } from "./telephone-pictionary/plan.js";
import { scoreChain } from "./telephone-pictionary/scoring.js";
import { LOCKED } from "./telephone-pictionary/matching.js";

export const manifest = {
  id: "telephone-pictionary", version: "1.0.0", contractVersion: 1,
  name: "Telephone Pictionary",
  blurb: "Write a silly phrase, then watch it get drawn and re-written down the line until it is unrecognisable.",
  minPlayers: MIN_PLAYERS, maxPlayers: 99, capacity: 100, lateJoin: "spectator",
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "pace", label: "Pacing (1 Fast, 2 Normal, 3 Relaxed)", def: 2, min: 1, max: 3, step: 1 }],
};

export function validateConfig(config = {}) {
  const pace = Number(config.pace ?? 2);
  if (!Number.isInteger(pace) || pace < 1 || pace > 3) throw new RangeError("pace must be 1, 2 or 3");
  return { pace };
}

export function create() {
  return {
    phase: "lobby", ri: 0, kind: "", deadline: 0, start: 0, paused: false, pausedAt: 0, pace: 2, time: null,
    seed: 0, order: [], offsets: [], kinds: [], L: 0, chains: [], pub: [], tasks: [], requests: {}, locks: {},
    blobs: {}, blobN: 0, rev: null, revOrder: [], scores: {}, spectatorPts: {}, endedEarly: false, dropped: 0,
  };
}
export function reset(state) { Object.assign(state, create()); }

const isPlayer = (p) => !p.spectator && !p.left;
const secs = (n) => n * 1000;

export function begin(state, players, config, now) {
  const active = players.filter(isPlayer);
  if (active.length < MIN_PLAYERS) return "Telephone Pictionary needs at least " + MIN_PLAYERS + " players (spectators do not count)";
  const fresh = create();
  Object.assign(state, fresh);
  state.pace = config.pace;
  state.time = { write: PRESETS[config.pace].write, draw: PRESETS[config.pace].draw, guess: PRESETS[config.pace].guess };
  state.seed = (now >>> 0) || 1;
  const plan = assign(active.map((p) => p.id), config.pace, state.seed);
  Object.assign(state, { order: plan.order, offsets: plan.offsets, kinds: plan.kinds, L: plan.L });
  state.chains = plan.order.map((author, c) => ({ c, author, items: [], guesses: [], spec: [], log: [] }));
  const rng = makeRng(state.seed + 7);
  state.pub = shuffled(plan.order.map((_, c) => c), rng); // public chain numbers are shuffled so a number does not reveal its author
  // Each player is dealt two locked words for their original phrase (never the connector); they may re-draw them once.
  for (const id of plan.order) {
    const idx = shuffled([0, 1, 2, 4], rng).slice(0, 2).sort();
    state.locks[id] = { idx, words: idx.map((i) => suggestOne(rng, i, null)), left: 1, fill: suggest(rng) }; // fill: starter words for the free boxes
  }
  for (const id of plan.order) state.scores[id] = 0;
  startRound(state, players, 0, now);
}

// ---------- rounds ----------
const lastDrawing = (chain) => [...chain.items].reverse().find((it) => it.kind === "draw");
const pubNo = (state, c) => state.pub.indexOf(c) + 1;

function taskKind(state, chain, ri) {
  if (ri === 0) return "write";
  if (state.kinds[ri] === "guess") return lastDrawing(chain) ? "guess" : null;
  const n = chain.items.length;
  if (n === 0) return null; // the phrase was never written, so this chain cannot continue
  return n % 2 ? "draw" : "write";
}

function startRound(state, players, ri, now) {
  for (;; ri++) {
    if (ri >= state.kinds.length) return startReveal(state, players, now);
    state.ri = ri; state.phase = "play"; state.kind = state.kinds[ri]; state.requests = {};
    const P = state.order.length, tasks = [];
    state.order.forEach((pid, seat) => {
      const chain = state.chains[chainFor(P, seat, ri, state.offsets)], kind = taskKind(state, chain, ri);
      if (!kind) return;
      let src = null;
      if (ri > 0 && (kind === "draw" || kind === "write")) {
        const prev = chain.items[chain.items.length - 1];
        src = prev.kind === "write" ? { type: "phrase", fields: prev.fields } : { type: "draw", ref: prev.ref };
      } else if (kind === "guess") src = { type: "draw", ref: lastDrawing(chain).ref };
      tasks.push({ pid, c: chain.c, kind, start: now, end: now + secs(state.time[kind]), extra: 0, status: "pending", src, spec: false });
    });
    if (state.kinds[ri] === "guess") {
      const eligible = state.chains.filter((c) => lastDrawing(c)), watchers = players.filter((p) => p.spectator && !p.left).sort((a, b) => (a.id < b.id ? -1 : 1));
      watchers.forEach((w, j) => {
        for (let k = 0; k < eligible.length; k++) {
          const chain = eligible[(j * 7 + (ri - state.L - 1) * 3 + k) % eligible.length];
          if (chain.spec.some((s) => s.by === w.id)) continue;
          tasks.push({ pid: w.id, c: chain.c, kind: "guess", start: now, end: now + secs(state.time.guess), extra: 0, status: "pending", src: { type: "draw", ref: lastDrawing(chain).ref }, spec: true });
          break;
        }
      });
    }
    state.tasks = tasks;
    if (tasks.some((t) => !t.spec)) { recalc(state); return; }
  }
}

function recalc(state) {
  if (state.paused) { state.deadline = 0; return; }
  if (state.phase === "play") {
    const pend = state.tasks.filter((t) => !t.spec && t.status === "pending");
    state.deadline = pend.length ? Math.min(...pend.map((t) => t.end + t.extra)) : 0;
    state.start = pend.length ? Math.min(...pend.map((t) => t.start)) : 0;
  } else if (state.phase === "reveal" && state.rev) { state.deadline = state.rev.deadline; state.start = state.rev.start; }
  else { state.deadline = 0; state.start = 0; }
}

function settle(state, players, now) {
  if (state.phase !== "play") return;
  if (state.tasks.some((t) => !t.spec && t.status === "pending")) return recalc(state);
  for (const t of state.tasks) {
    const chain = state.chains[t.c];
    if (!t.spec) chain.log[state.ri] = { pid: t.pid, kind: t.kind, status: t.status };
  }
  startRound(state, players, state.ri + 1, now);
}

export function advance(state, players, now) {
  if (state.paused) return;
  if (state.phase === "play") {
    for (const t of state.tasks) if (t.status === "pending" && now >= t.end + (t.spec ? 0 : t.extra)) { t.status = "skipped"; delete state.requests[t.pid]; }
    settle(state, players, now);
  } else if (state.phase === "reveal" && state.rev && now >= state.rev.deadline) stepReveal(state, now);
  recalc(state);
}

// ---------- reveal and results ----------
// A chain is scored and revealed once it has a final drawing. After an early end it also needs at least one independent guess.
const isComplete = (state, chain) => !!lastDrawing(chain) && (!state.endedEarly || chain.guesses.length > 0);

function startReveal(state, players, now) {
  const done = state.chains.filter((c) => isComplete(state, c));
  state.dropped = state.chains.length - done.length;
  const totals = {};
  for (const chain of done) {
    chain.score = scoreChain(chain);
    for (const id in chain.score.totals) totals[id] = (totals[id] || 0) + chain.score.totals[id];
    for (const sp of chain.score.spectators) state.spectatorPts[sp.by] = (state.spectatorPts[sp.by] || 0) + sp.points;
  }
  for (const id of state.order) state.scores[id] = totals[id] || 0;
  state.revOrder = shuffled(done.map((c) => c.c), makeRng(state.seed + 99));
  state.tasks = []; state.requests = {};
  if (!state.revOrder.length) return toFinal(state);
  state.phase = "reveal"; state.kind = "reveal";
  state.rev = { i: 0, step: 0, start: now, deadline: now + secs(revealItem(state.order.length)) };
  recalc(state);
}
const stepLen = (state, chain, step) => {
  const n = chain.items.length, N = state.order.length;
  if (step < n) return secs(revealItem(N) + (chain.items[step].kind === "draw" ? 1 : 0));
  return secs(revealSummary(N) + 1.5 * (chain.guesses.length + (chain.spec || []).length));
};
function stepReveal(state, now) {
  const rev = state.rev, chain = state.chains[state.revOrder[rev.i]];
  if (rev.step < chain.items.length) rev.step++; else { rev.i++; rev.step = 0; }
  if (rev.i >= state.revOrder.length) return toFinal(state);
  const next = state.chains[state.revOrder[rev.i]];
  rev.start = now; rev.deadline = now + stepLen(state, next, rev.step);
}
function toFinal(state) { state.phase = "final"; state.kind = "final"; state.rev = null; state.deadline = 0; state.start = 0; state.paused = false; }

export function getResults(state, players) {
  if (state.phase !== "final") return null;
  const ranked = state.order.map((id) => ({ playerId: id, score: state.scores[id] || 0 })).sort((a, b) => b.score - a.score);
  let place = 0, last = null;
  return { placements: ranked.map((p, i) => { if (last === null || p.score !== last) place = i + 1; last = p.score; return { ...p, place }; }) };
}

// ---------- messages ----------
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const taskOf = (state, id) => state.tasks.find((t) => t.pid === id && t.status === "pending");

export function handle(state, players, config, me, m, now) {
  const host = me.role === "host", playing = state.phase === "play", self = players.find((p) => p.id === me.id);
  if (m.type === "role" && me.role === "player" && state.phase === "lobby" && self) { self.spectator = !!m.spectator; return; }
  if (host) return hostMessage(state, players, m, now, playing);
  if (me.role !== "player" || !self) return;
  if (m.type === "moreTime" && playing && !state.paused) { const t = taskOf(state, me.id); if (t && !t.spec) state.requests[me.id] = now; return; }
  if (m.type === "reroll" && playing && state.ri === 0 && taskOf(state, me.id)) {
    const L = state.locks[me.id];
    if (L && L.left > 0) { L.words = L.idx.map((i, k) => suggestOne(Math.random, i, L.words[k])); L.left--; }
    return;
  }
  if (m.type === "submit") return submit(state, players, me, m, now);
}

function hostMessage(state, players, m, now, playing) {
  const live = playing || state.phase === "reveal";
  if (m.type === "pace" && live) {
    const v = Number(m.value);
    if (PRESETS[v]) { state.pace = v; state.time = { write: PRESETS[v].write, draw: PRESETS[v].draw, guess: PRESETS[v].guess }; }
  } else if (m.type === "adjust" && playing && ["write", "draw", "guess"].includes(m.kind)) {
    const delta = clamp(Math.round(Number(m.delta) / 5) * 5, -30, 30);
    if (!delta) return;
    const before = state.time[m.kind];
    state.time[m.kind] = clamp(before + delta, 5, 300);
    const applied = state.time[m.kind] - before;
    for (const t of state.tasks) if (t.status === "pending" && t.kind === m.kind) t.end = Math.max(t.end + secs(applied), (state.paused ? state.pausedAt : now) + 3000);
    recalc(state);
  } else if (m.type === "pause" && live && !state.paused) { state.paused = true; state.pausedAt = now; recalc(state); }
  else if (m.type === "resume" && live && state.paused) {
    const d = now - state.pausedAt;
    for (const t of state.tasks) { t.start += d; t.end += d; }
    if (state.rev) { state.rev.start += d; state.rev.deadline += d; }
    state.paused = false; recalc(state);
  } else if (m.type === "grant" && playing && !state.paused) {
    const t = taskOf(state, m.id);
    if (t && !t.spec) { t.extra += secs(clamp(Math.round(Number(m.secs || 15) / 5) * 5, 5, 60)); delete state.requests[m.id]; recalc(state); }
  } else if (m.type === "deny") delete state.requests[m.id];
  else if (m.type === "revCtl" && state.phase === "reveal") {
    if (m.action === "pause" && !state.paused) { state.paused = true; state.pausedAt = now; recalc(state); }
    else if (m.action === "resume") hostMessage(state, players, { type: "resume" }, now, false);
    else if (m.action === "skip") { // jump to the next chain (or the leaderboard after the last one)
      state.rev.i++; state.rev.step = 0;
      if (state.rev.i >= state.revOrder.length) toFinal(state);
      else { state.rev.start = state.paused ? state.pausedAt : now; state.rev.deadline = state.rev.start + stepLen(state, state.chains[state.revOrder[state.rev.i]], 0); recalc(state); }
    }
  } else if (m.type === "end" && playing) {
    for (const t of state.tasks) if (t.status === "pending") t.status = "skipped";
    state.endedEarly = true; state.paused = false;
    startReveal(state, players, now);
  } else if (m.type === "end" && state.phase === "reveal") { toFinal(state); }
}

function submit(state, players, me, m, now) {
  if (state.phase !== "play") return "There is nothing to submit right now";
  if (state.paused) return "The game is paused";
  const t = taskOf(state, me.id);
  if (!t) return "You do not have a turn right now";
  if (now > t.end + (t.spec ? 0 : t.extra)) return "Time is up for this turn";
  const chain = state.chains[t.c];
  if (t.kind === "draw") {
    const r = cleanDrawing(m.data);
    if (r.error) return r.error;
    const ref = "d" + ++state.blobN;
    state.blobs[ref] = r.data;
    chain.items.push({ by: me.id, kind: "draw", ref, ri: state.ri });
  } else {
    // The connector is a free word chosen by the original writer: everyone after them gets it locked in and it never scores.
    let input = m.fields;
    if (!chain.items.length) { // the original phrase: the two locked words are enforced, the rest is the writer's own
      const L = state.locks[me.id];
      input = Array.isArray(m.fields) ? [...m.fields] : [];
      if (L) L.idx.forEach((i, k) => { input[i] = L.words[k]; });
    } else { input = Array.isArray(m.fields) ? [...m.fields] : []; input[LOCKED] = chain.items[0].fields[LOCKED]; }
    const r = cleanFields(input);
    if (r.error) return r.error;
    if (t.kind === "write") chain.items.push({ by: me.id, kind: "write", fields: r.fields, ri: state.ri });
    else if (t.spec) chain.spec.push({ by: me.id, fields: r.fields });
    else chain.guesses.push({ by: me.id, fields: r.fields, no: state.ri - state.L });
  }
  t.status = "done"; delete state.requests[me.id];
  settle(state, players, now);
}

// ---------- views ----------
function nameMap(players) { return Object.fromEntries(players.map((p) => [p.id, p.name])); }

export function view(state, players, me) {
  const out = { phase: state.phase, ri: state.ri, rounds: state.kinds.length, kind: state.kind, paused: state.paused, pace: state.pace, time: state.time, you: me.id || null, deadline: state.deadline, start: state.start };
  const active = players.filter(isPlayer);
  if (state.phase === "lobby") {
    out.est = estimate(active.length);
    out.counts = { players: active.length, spectators: players.filter((p) => p.spectator && !p.left).length, min: MIN_PLAYERS };
    return out;
  }
  const names = nameMap(players);
  out.pace = state.pace; out.total = state.order.length;
  if (state.phase === "play") {
    const mine = me.role === "player" ? taskOf(state, me.id) : null;
    if (mine) {
      const chain = state.chains[mine.c];
      out.deadline = mine.end + (mine.spec ? 0 : mine.extra); out.start = mine.start;
      out.my = { id: state.ri + ":" + me.id, kind: mine.kind, spec: mine.spec, src: mine.src, requested: !!state.requests[me.id], chain: pubNo(state, mine.c) };
      if (mine.kind !== "draw" && chain.items.length) out.my.lock = chain.items[0].fields[LOCKED];
      if (state.ri === 0 && state.locks[me.id]) out.my.locks = state.locks[me.id];
      if (!mine.spec) out.my.strip = strip(state, chain, names);
    }
    const tasks = state.tasks.filter((t) => !t.spec);
    out.progress = { done: tasks.filter((t) => t.status !== "pending").length, total: tasks.length };
    out.waiting = !mine && me.role === "player" && state.order.includes(me.id);
    if (me.role !== "player" || !state.order.includes(me.id)) {
      // Public screens (host, TV, spectators): which chain waits for what, without any content.
      out.chains = state.tasks.filter((t) => !t.spec).map((t) => ({ n: pubNo(state, t.c), kind: t.kind, who: names[t.pid], st: t.status })).sort((a, b) => a.n - b.n);
    }
    if (state.paused) out.deadline = 0;
    if (me.role === "host") {
      out.requests = Object.keys(state.requests).map((id) => ({ id, name: names[id] }));
      out.pending = tasks.filter((t) => t.status === "pending").map((t) => ({ id: t.pid, name: names[t.pid], kind: t.kind, left: Math.max(0, t.end + t.extra) }));
    }
    return out;
  }
  if (state.paused) out.deadline = 0; // the countdown is frozen while paused
  if (state.phase === "reveal") { out.rev = revealView(state, names); return out; }
  if (state.phase === "final") {
    out.scores = state.order.map((id) => ({ id, name: names[id], score: state.scores[id] || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    out.watchers = Object.entries(state.spectatorPts).map(([id, pts]) => ({ id, name: names[id] || "?", pts })).sort((a, b) => b.pts - a.pts);
    out.dropped = state.dropped; out.early = state.endedEarly;
  }
  return out;
}

// The participants of one chain and how each step is going (names only, never content).
function strip(state, chain, names) {
  const P = state.order.length, rows = [{ name: names[chain.author], kind: "write", st: "author" }];
  for (let r = 1; r < state.kinds.length; r++) {
    const seat = (chain.c + state.offsets[r - 1]) % P, pid = state.order[seat], log = chain.log[r];
    const kind = log ? log.kind : state.kinds[r];
    rows.push({ name: names[pid], kind, st: r < state.ri || log ? (log?.status || "done") : r === state.ri ? "now" : "next" });
  }
  return rows;
}

function revealView(state, names) {
  const rev = state.rev, chain = state.chains[state.revOrder[rev.i]], n = chain.items.length, summary = rev.step >= n;
  const original = chain.items[0].fields, sc = chain.score;
  const pts = {}; for (const e of sc.entries) pts[e.by + ":" + e.step] = e;
  const shown = chain.items.slice(0, summary ? n : rev.step + 1).map((it, idx) => {
    const e = sc.entries.find((x) => x.role === "writer" && x.step === idx);
    return { by: names[it.by], kind: it.kind, fields: it.fields, ref: it.ref, match: e?.match, points: e?.points, step: idx };
  });
  const v = { i: rev.i, of: state.revOrder.length, n, step: rev.step, summary, author: names[chain.author], original, items: shown, start: rev.start, deadline: rev.deadline };
  if (summary) {
    v.guesses = sc.entries.filter((e) => e.role === "guesser").map((e) => ({ by: names[e.by], fields: e.fields, match: e.match, points: e.points, step: e.step }));
    v.spectators = sc.spectators.map((s) => ({ by: names[s.by] || "Spectator", fields: s.fields, match: s.match, points: s.points, chainPoints: s.chainPoints }));
    v.totals = Object.entries(sc.totals).map(([id, p]) => ({ name: names[id], points: p, extra: sc.extra[id] || 0 })).sort((a, b) => b.points - a.points);
  }
  return v;
}

// A drawing may only be fetched by someone who is currently allowed to see it.
export function readBlob(state, players, me, id) {
  const data = state.blobs[id];
  if (!data) return null;
  if (me.role === "player") {
    const t = taskOf(state, me.id);
    if (t && t.src && t.src.ref === id) return data;
  }
  const owner = state.chains.find((c) => c.items.some((it) => it.ref === id));
  if (!owner) return null;
  if (state.phase === "final") return owner.score ? data : null;
  if (state.phase === "reveal" && state.rev) {
    const at = state.revOrder.indexOf(owner.c), rev = state.rev;
    if (at >= 0 && at <= rev.i) return data;
  }
  return null;
}

// ---------- bots (for testing) ----------
const BOT_NAMES = ["Botty", "Beep", "Boop", "Sparky", "Robo", "Gizmo", "Pixel", "Widget"];
const rnd = (n) => Math.floor(Math.random() * n);
export function createBot(players, id) {
  const name = BOT_NAMES.find((b) => !players.some((p) => p.name === b)) || "Bot" + (players.filter((p) => p.bot).length + 1);
  return { player: { id, token: "", bot: true, name } };
}
export function botMessages(state, players, bot) {
  if (state.phase !== "play" || state.paused) return [];
  const t = taskOf(state, bot.id);
  if (!t) return [];
  if (t.kind === "draw") {
    const s = [];
    for (let k = 0; k < 4; k++) { const x = 100 + rnd(600), y = 100 + rnd(400); s.push([rnd(8), 6 + rnd(10), x, y, x + rnd(120), y + rnd(120), x + rnd(200), y + rnd(80)]); }
    return [{ type: "submit", data: JSON.stringify({ w: 800, h: 600, s }) }];
  }
  const fields = VOCAB.map((l) => l[rnd(l.length)]); // the server swaps in a bot's locked words on submit
  return [{ type: "submit", fields }];
}
export function botDelay() { return 800 + Math.random() * 1700; }
