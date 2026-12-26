// Alien Among Us: everyone except one player knows the secret space location. Each player gives a one-word clue, then the
// crew votes for the alien. A caught alien can still win by guessing the location.
import { isActive, secs, makeRng, shuffled, cleanWord, liveIds, nameOf, finalScores, results, addScore, baseView, newBotName, BOT_NAMES } from "./party-kit/kit.js";
import { LOCATIONS, BOT_CLUES } from "./alien-among-us/data.js";

export const MIN_PLAYERS = 4;
const CLUE_MS = secs(45), DISCUSS_MS = secs(60), VOTE_MS = secs(30), GUESS_MS = secs(25), REVEAL_MS = secs(10);

export const manifest = {
  id: "alien-among-us", version: "1.0.0", contractVersion: 1,
  name: "Alien Among Us",
  blurb: "One of you is a sneaky alien who does not know where the crew is. Give clues, find the alien, or bluff your way through.",
  minPlayers: MIN_PLAYERS, maxPlayers: 12, capacity: 13,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "rounds", label: "Rounds", def: 3, min: 1, max: 6, step: 1 }],
};
export function validateConfig(config = {}) {
  const rounds = Number(config.rounds ?? 3);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 6) throw new RangeError("rounds must be 1 to 6");
  return { rounds };
}
export function create() {
  return { phase: "lobby", ri: 0, round: 0, rounds: 3, deadline: 0, start: 0, ids: [], order: [], locs: [], alien: "", loc: "", clues: {}, votes: {}, guess: null, choices: [], scores: {}, last: null, seed: 1 };
}
export function reset(state) { Object.assign(state, create()); }
function setPhase(state, phase, ms, now) { state.phase = phase; state.ri++; state.start = now; state.deadline = ms ? now + ms : 0; }

export function begin(state, players, config, now) {
  const active = players.filter(isActive);
  if (active.length < MIN_PLAYERS) return "Alien Among Us needs at least " + MIN_PLAYERS + " players";
  Object.assign(state, create());
  state.seed = (now >>> 0) || 1;
  const rng = makeRng(state.seed);
  state.rounds = config.rounds;
  state.ids = active.map((p) => p.id);
  state.order = shuffled(state.ids, rng);
  state.locs = shuffled(LOCATIONS, rng);
  for (const id of state.ids) state.scores[id] = 0;
  startRound(state, 1, now);
}
function startRound(state, round, now) {
  state.round = round;
  state.alien = state.order[(round - 1) % state.order.length]; // everyone takes a turn as the alien before anyone repeats
  state.loc = state.locs[round - 1];
  state.clues = {}; state.votes = {}; state.guess = null; state.last = null;
  const rng = makeRng(state.seed + round * 17);
  state.choices = shuffled([state.loc, ...shuffled(LOCATIONS.filter((l) => l !== state.loc), rng).slice(0, 9)], rng);
  setPhase(state, "clue", CLUE_MS, now);
}

const allIn = (state, players, bag) => liveIds(state, players).every((id) => id in bag);

function countVotes(state) {
  const n = {}; for (const id of state.ids) n[id] = 0;
  for (const [from, to] of Object.entries(state.votes)) if (from !== to && to in n) n[to]++;
  return n;
}
const caught = (state) => { const n = countVotes(state), a = n[state.alien]; return a > 0 && state.ids.every((id) => id === state.alien || n[id] < a); };

function conclude(state, players, now) {
  const n = countVotes(state), isCaught = caught(state), pts = {};
  const guessedRight = isCaught && state.guess === state.loc;
  const crew = state.ids.filter((id) => id !== state.alien);
  let outcome;
  if (!isCaught) { outcome = "The alien got away!"; pts[state.alien] = 400; }
  else if (guessedRight) { outcome = "The alien was caught but guessed the location!"; pts[state.alien] = 300; for (const id of crew) if (state.votes[id] === state.alien) pts[id] = 100; }
  else { outcome = "The crew caught the alien!"; for (const id of crew) pts[id] = 200 + (state.votes[id] === state.alien ? 100 : 0); }
  for (const [id, p] of Object.entries(pts)) addScore(state, id, p);
  state.last = {
    alien: nameOf(players, state.alien), alienId: state.alien, loc: state.loc, outcome, caught: isCaught, guess: state.guess,
    votes: state.ids.map((id) => ({ id, name: nameOf(players, id), votes: n[id] })).sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
    points: state.ids.map((id) => ({ id, name: nameOf(players, id), pts: pts[id] || 0 })).filter((x) => x.pts).sort((a, b) => b.pts - a.pts),
  };
  setPhase(state, "reveal", REVEAL_MS, now);
}

export function advance(state, players, now) {
  if (state.phase === "clue") setPhase(state, "discuss", DISCUSS_MS, now);
  else if (state.phase === "discuss") setPhase(state, "vote", VOTE_MS, now);
  else if (state.phase === "vote") { if (caught(state)) setPhase(state, "guess", GUESS_MS, now); else conclude(state, players, now); }
  else if (state.phase === "guess") conclude(state, players, now);
  else if (state.phase === "reveal") { if (state.round >= state.rounds) setPhase(state, "final", 0, now); else startRound(state, state.round + 1, now); }
}

export function handle(state, players, config, me, m, now) {
  if (me.role === "host") {
    if (m.type === "skip" && ["clue", "discuss", "vote", "guess", "reveal"].includes(state.phase)) advance(state, players, now);
    else if (m.type === "end" && !["lobby", "final"].includes(state.phase)) setPhase(state, "final", 0, now);
    return;
  }
  if (me.role !== "player" || !state.ids.includes(me.id)) return;
  if (m.type === "clue" && state.phase === "clue") {
    if (me.id in state.clues) return "You already gave your clue";
    const w = cleanWord(m.word, 16);
    if (!w) return "Give a single word (letters and numbers only)";
    state.clues[me.id] = w;
    if (allIn(state, players, state.clues)) advance(state, players, now);
  } else if (m.type === "vote" && state.phase === "vote") {
    if (me.id in state.votes) return "You already voted";
    const to = String(m.id || "");
    if (to === me.id) return "You cannot vote for yourself";
    if (!state.ids.includes(to)) return "Pick one of the players";
    state.votes[me.id] = to;
    if (allIn(state, players, state.votes)) advance(state, players, now);
  } else if (m.type === "guess" && state.phase === "guess") {
    if (me.id !== state.alien) return "Only the alien guesses";
    if (!state.choices.includes(m.loc)) return "Pick one of the places";
    state.guess = m.loc;
    advance(state, players, now);
  }
}

export function view(state, players, me) {
  const out = baseView(state);
  if (state.phase === "lobby") { out.counts = { players: players.filter(isActive).length, min: MIN_PLAYERS }; return out; }
  out.rounds = state.rounds; out.round = state.round; out.you = me.id || null;
  const L = liveIds(state, players), isHostish = me.role === "host" || me.role === "tv";
  const isPlayer = state.ids.includes(me.id), isAlien = me.id === state.alien;
  if (["clue", "discuss", "vote", "guess"].includes(state.phase)) {
    out.isPlayer = isPlayer;
    if (isPlayer) { out.role = isAlien ? "alien" : "crew"; if (!isAlien) out.loc = state.loc; }
    if (state.phase === "clue") {
      out.progress = { done: Object.keys(state.clues).length, total: L.length };
      if (isHostish) out.waiting = L.filter((id) => !(id in state.clues)).map((id) => nameOf(players, id));
      out.mine = state.clues[me.id] || null;
    } else {
      out.clues = state.order.filter((id) => L.includes(id)).map((id) => ({ id, name: nameOf(players, id), word: state.clues[id] || "(no clue)" }));
    }
    if (state.phase === "vote") {
      out.progress = { done: Object.keys(state.votes).length, total: L.length };
      if (isHostish) out.waiting = L.filter((id) => !(id in state.votes)).map((id) => nameOf(players, id));
      out.options = state.ids.filter((id) => id !== me.id).map((id) => ({ id, name: nameOf(players, id) }));
      out.mine = state.votes[me.id] || null;
    }
    if (state.phase === "guess") { out.alienName = nameOf(players, state.alien); if (isAlien) out.choices = state.choices; }
  } else if (state.phase === "reveal") out.last = state.last;
  else if (state.phase === "final") out.scores = finalScores(state, players);
  return out;
}
export const getResults = (state) => results(state);

export function createBot(players, id) { return { player: { id, token: "", bot: true, name: newBotName(players, BOT_NAMES) } }; }
export function botMessages(state, players, bot) {
  if (!state.ids.includes(bot.id)) return [];
  const pickOther = () => { const o = state.ids.filter((id) => id !== bot.id); return o[Math.floor(Math.random() * o.length)]; };
  if (state.phase === "clue" && !(bot.id in state.clues)) return [{ type: "clue", word: BOT_CLUES[Math.floor(Math.random() * BOT_CLUES.length)] }];
  if (state.phase === "vote" && !(bot.id in state.votes)) return [{ type: "vote", id: pickOther() }];
  if (state.phase === "guess" && bot.id === state.alien) return [{ type: "guess", loc: state.choices[Math.floor(Math.random() * state.choices.length)] }];
  return [];
}
export const botDelay = () => 800 + Math.random() * 2500;
