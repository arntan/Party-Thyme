// Comeback Kings: everybody writes funny answers to prompts, two answers meet head to head, everybody else votes.
// Each round has up to six matchups. A player can be in two matchups at once, never in a matchup they vote on.
import { isActive, secs, makeRng, shuffled, cleanText, liveIds, nameOf, finalScores, results, addScore, baseView, newBotName, BOT_NAMES } from "./party-kit/kit.js";
import { PROMPTS, ANSWERS } from "./comeback-kings/prompts.js";

export const MIN_PLAYERS = 3, MAX_MATCHUPS = 6, MAX_LEN = 70;
const WRITE_MS = secs(60), VOTE_MS = secs(20), REVEAL_MS = secs(7);

export const manifest = {
  id: "comeback-kings", version: "1.0.0", contractVersion: 1,
  name: "Comeback Kings",
  blurb: "Write the funniest answer to a silly prompt. Two answers go head to head and everyone else votes for the best.",
  minPlayers: MIN_PLAYERS, maxPlayers: 20, capacity: 21,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "rounds", label: "Rounds", def: 3, min: 1, max: 5, step: 1 }],
};
export function validateConfig(config = {}) {
  const rounds = Number(config.rounds ?? 3);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5) throw new RangeError("rounds must be 1 to 5");
  return { rounds };
}
export function create() {
  return { phase: "lobby", ri: 0, round: 0, rounds: 3, deadline: 0, start: 0, ids: [], scores: {}, matchups: [], cur: 0, order: [], ptr: 0, prompts: [], seed: 1, last: null };
}
export function reset(state) { Object.assign(state, create()); }

function setPhase(state, phase, ms, now) { state.phase = phase; state.ri++; state.start = now; state.deadline = ms ? now + ms : 0; }

export function begin(state, players, config, now) {
  const active = players.filter(isActive);
  if (active.length < MIN_PLAYERS) return "Comeback Kings needs at least " + MIN_PLAYERS + " players";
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
  const P = state.ids.length, M = Math.min(P, MAX_MATCHUPS), rng = makeRng(state.seed + round * 31);
  state.matchups = [];
  for (let k = 0; k < M; k++) {
    const a = state.order[(state.ptr + 2 * k) % P], b = state.order[(state.ptr + 2 * k + 1) % P];
    state.matchups.push({ prompt: state.prompts[(round - 1) * MAX_MATCHUPS + k], a, b, ansA: null, ansB: null, votes: {}, flip: rng() < 0.5 });
  }
  state.ptr = (state.ptr + 2 * M) % P;
  state.cur = 0; state.last = null;
  setPhase(state, "write", WRITE_MS, now);
}

const live = (state, players) => new Set(liveIds(state, players));
// Answers still missing from players who are in the room.
function missing(state, players) {
  const L = live(state, players); let n = 0;
  for (const m of state.matchups) { if (m.ansA === null && L.has(m.a)) n++; if (m.ansB === null && L.has(m.b)) n++; }
  return n;
}
const voters = (state, players, m) => liveIds(state, players).filter((id) => id !== m.a && id !== m.b);

function openMatchup(state, players, now) {
  // find the next matchup that has something to show; matchups nobody answered are skipped
  while (state.cur < state.matchups.length) {
    const m = state.matchups[state.cur];
    if (m.ansA === null && m.ansB === null) { state.cur++; continue; }
    if (m.ansA === null || m.ansB === null) { m.forfeit = true; finishMatchup(state, players, now); return; } // only one answer: it wins without a vote
    if (!voters(state, players, m).length) { finishMatchup(state, players, now); return; }
    setPhase(state, "vote", VOTE_MS, now);
    return;
  }
  // all matchups of the round are done
  if (state.round >= state.rounds) setPhase(state, "final", 0, now);
  else startRound(state, state.round + 1, now);
}

function finishMatchup(state, players, now) {
  const m = state.matchups[state.cur], mult = state.round;
  let va = 0, vb = 0;
  for (const [id, pick] of Object.entries(m.votes)) { if (id === m.a || id === m.b) continue; if (pick === "a") va++; else if (pick === "b") vb++; }
  let pa = va * 100 * mult, pb = vb * 100 * mult;
  const nVoters = va + vb;
  if (m.forfeit) { if (m.ansA !== null) pa = 300 * mult; else pb = 300 * mult; }
  else if (nVoters >= 2 && va === 0) pb += 200 * mult; // shut-out bonus
  else if (nVoters >= 2 && vb === 0) pa += 200 * mult;
  if (m.ansA !== null) addScore(state, m.a, pa);
  if (m.ansB !== null) addScore(state, m.b, pb);
  const win = m.forfeit ? (m.ansA !== null ? "a" : "b") : va === vb ? null : va > vb ? "a" : "b";
  state.last = {
    prompt: m.prompt, mult, forfeit: !!m.forfeit,
    answers: [
      { who: m.a, name: nameOf(players, m.a), text: m.ansA, votes: va, points: pa, win: win === "a" },
      { who: m.b, name: nameOf(players, m.b), text: m.ansB, votes: vb, points: pb, win: win === "b" },
    ].filter((x) => x.text !== null),
  };
  setPhase(state, "reveal", REVEAL_MS, now);
}

export function advance(state, players, now) {
  if (state.phase === "write") { state.cur = 0; openMatchup(state, players, now); }
  else if (state.phase === "vote") finishMatchup(state, players, now);
  else if (state.phase === "reveal") { state.cur++; state.last = null; openMatchup(state, players, now); }
}

export function handle(state, players, config, me, m, now) {
  if (me.role === "host") {
    if (m.type === "skip" && ["write", "vote", "reveal"].includes(state.phase)) advance(state, players, now);
    else if (m.type === "end" && !["lobby", "final"].includes(state.phase)) setPhase(state, "final", 0, now);
    return;
  }
  if (me.role !== "player" || !state.ids.includes(me.id)) return;
  if (m.type === "answer" && state.phase === "write") {
    const mu = state.matchups[Number(m.m)];
    if (!mu) return "That prompt does not exist";
    const slot = mu.a === me.id ? "ansA" : mu.b === me.id ? "ansB" : null;
    if (!slot) return "That prompt is not yours";
    if (mu[slot] !== null) return "You already answered that one";
    const text = cleanText(m.text, MAX_LEN);
    if (!text) return "Write something first";
    mu[slot] = text;
    if (!missing(state, players)) advance(state, players, now);
  } else if (m.type === "vote" && state.phase === "vote") {
    const mu = state.matchups[state.cur];
    if (mu.a === me.id || mu.b === me.id) return "Your own answer is being judged: no voting this time";
    if (me.id in mu.votes) return "You already voted";
    const idx = Number(m.pick);
    if (idx !== 0 && idx !== 1) return "Pick an answer";
    mu.votes[me.id] = (idx === 0) !== mu.flip ? "a" : "b"; // display position 0 is answer A unless the matchup is flipped
    if (voters(state, players, mu).every((id) => id in mu.votes)) finishMatchup(state, players, now);
  }
}

export function view(state, players, me) {
  const out = baseView(state);
  if (state.phase === "lobby") { out.counts = { players: players.filter(isActive).length, min: MIN_PLAYERS }; return out; }
  out.rounds = state.rounds; out.round = state.round; out.total = state.matchups.length; out.n = state.cur + 1;
  const L = live(state, players), isHostish = me.role === "host" || me.role === "tv";
  if (state.phase === "write") {
    let need = 0, done = 0; const waiting = new Set();
    for (const m of state.matchups) for (const [id, v] of [[m.a, m.ansA], [m.b, m.ansB]]) if (L.has(id)) { need++; if (v !== null) done++; else waiting.add(id); }
    out.progress = { done, total: need };
    if (isHostish) out.waiting = [...waiting].map((id) => nameOf(players, id));
    out.mine = [];
    state.matchups.forEach((m, i) => {
      const isA = m.a === me.id, isB = m.b === me.id;
      if (!isA && !isB) return;
      const ans = isA ? m.ansA : m.ansB;
      out.mine.push({ m: i, prompt: m.prompt, done: ans !== null, text: ans ?? "" });
    });
  } else if (state.phase === "vote") {
    const mu = state.matchups[state.cur];
    out.prompt = mu.prompt; out.mult = state.round;
    const texts = [mu.ansA, mu.ansB]; if (mu.flip) texts.reverse();
    out.options = texts;
    out.isAnswerer = mu.a === me.id || mu.b === me.id;
    const v = mu.votes[me.id];
    out.mine = v === undefined ? null : ((v === "a") !== mu.flip ? 0 : 1);
    const vs = voters(state, players, mu);
    out.progress = { done: vs.filter((id) => id in mu.votes).length, total: vs.length };
    if (isHostish) out.waiting = vs.filter((id) => !(id in mu.votes)).map((id) => nameOf(players, id));
  } else if (state.phase === "reveal") out.last = state.last;
  else if (state.phase === "final") out.scores = finalScores(state, players);
  out.you = me.id || null;
  return out;
}
export const getResults = (state) => results(state);

export function createBot(players, id) { return { player: { id, token: "", bot: true, name: newBotName(players, BOT_NAMES) } }; }
export function botMessages(state, players, bot) {
  if (!state.ids.includes(bot.id)) return [];
  if (state.phase === "write") {
    const out = [];
    state.matchups.forEach((m, i) => {
      if ((m.a === bot.id && m.ansA === null) || (m.b === bot.id && m.ansB === null)) out.push({ type: "answer", m: i, text: ANSWERS[Math.floor(Math.random() * ANSWERS.length)] });
    });
    return out;
  }
  if (state.phase === "vote") {
    const mu = state.matchups[state.cur];
    if (mu.a === bot.id || mu.b === bot.id || bot.id in mu.votes) return [];
    return [{ type: "vote", pick: Math.random() < 0.5 ? 0 : 1 }];
  }
  return [];
}
export const botDelay = () => 800 + Math.random() * 2500;
