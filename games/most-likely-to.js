// Most Likely To: a prompt appears, everybody votes for the player it fits best, the votes are revealed.
// One vote each, no voting for yourself. Points: 100 per vote you receive, plus 100 for voting with the winner.
import { isActive, secs, makeRng, shuffled, liveIds, nameOf, finalScores, results, addScore, baseView, newBotName, BOT_NAMES } from "./party-kit/kit.js";
import { PROMPTS } from "./most-likely-to/prompts.js";

export const MIN_PLAYERS = 3;
const VOTE_MS = secs(25), REVEAL_MS = secs(8);

export const manifest = {
  id: "most-likely-to", version: "1.0.0", contractVersion: 1,
  name: "Most Likely To",
  blurb: "A silly prompt appears. Everyone secretly votes for the friend it fits best. Then the votes are revealed.",
  minPlayers: MIN_PLAYERS, maxPlayers: 20, capacity: 21,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
  settings: [{ key: "rounds", label: "Rounds", def: 8, min: 3, max: 15, step: 1 }],
};
export function validateConfig(config = {}) {
  const rounds = Number(config.rounds ?? 8);
  if (!Number.isInteger(rounds) || rounds < 3 || rounds > 15) throw new RangeError("rounds must be 3 to 15");
  return { rounds };
}
export function create() {
  return { phase: "lobby", ri: 0, deadline: 0, start: 0, rounds: 8, ids: [], prompts: [], votes: {}, scores: {}, last: null };
}
export function reset(state) { Object.assign(state, create()); }

function setPhase(state, phase, ms, now) { state.phase = phase; state.start = now; state.deadline = ms ? now + ms : 0; }

export function begin(state, players, config, now) {
  const active = players.filter(isActive);
  if (active.length < MIN_PLAYERS) return "Most Likely To needs at least " + MIN_PLAYERS + " players";
  Object.assign(state, create());
  const rng = makeRng((now >>> 0) || 1);
  state.rounds = config.rounds;
  state.ids = active.map((p) => p.id);
  state.prompts = shuffled(PROMPTS, rng).slice(0, config.rounds);
  for (const id of state.ids) state.scores[id] = 0;
  state.ri = 0; setPhase(state, "vote", VOTE_MS, now);
}

function tally(state, players) {
  const votes = {};
  for (const id of state.ids) votes[id] = 0;
  for (const [from, to] of Object.entries(state.votes)) if (state.ids.includes(to) && from !== to) votes[to]++;
  const max = Math.max(0, ...Object.values(votes));
  const winners = max > 0 ? state.ids.filter((id) => votes[id] === max) : [];
  for (const id of state.ids) addScore(state, id, votes[id] * 100);
  for (const [from, to] of Object.entries(state.votes)) if (winners.includes(to)) addScore(state, from, 100);
  state.last = {
    prompt: state.prompts[state.ri],
    tally: state.ids.map((id) => ({ id, name: nameOf(players, id), votes: votes[id] })).sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name)),
    winners, max,
    cast: Object.entries(state.votes).map(([from, to]) => ({ from: nameOf(players, from), to: nameOf(players, to) })),
    nobody: state.ids.filter((id) => !(id in state.votes)).map((id) => nameOf(players, id)),
  };
}

export function advance(state, players, now) {
  if (state.phase === "vote") { tally(state, players); setPhase(state, "reveal", REVEAL_MS, now); }
  else if (state.phase === "reveal") {
    if (state.ri + 1 >= state.rounds) { setPhase(state, "final", 0, now); return; }
    state.ri++; state.votes = {}; state.last = null; setPhase(state, "vote", VOTE_MS, now);
  }
}

export function handle(state, players, config, me, m, now) {
  if (me.role === "host") {
    if (m.type === "skip" && (state.phase === "vote" || state.phase === "reveal")) advance(state, players, now);
    else if (m.type === "end" && state.phase !== "final" && state.phase !== "lobby") { setPhase(state, "final", 0, now); }
    return;
  }
  if (me.role !== "player" || state.phase !== "vote" || m.type !== "vote") return;
  if (!state.ids.includes(me.id)) return "You are watching this game";
  if (me.id in state.votes) return "You already voted";
  const to = String(m.id || "");
  if (to === me.id) return "You cannot vote for yourself";
  if (!state.ids.includes(to)) return "Pick one of the players";
  state.votes[me.id] = to;
  if (liveIds(state, players).every((id) => id in state.votes)) advance(state, players, now); // everyone voted: no need to wait
}

export function view(state, players, me) {
  const out = baseView(state);
  if (state.phase === "lobby") { out.counts = { players: players.filter(isActive).length, min: MIN_PLAYERS }; return out; }
  out.rounds = state.rounds;
  if (state.phase === "vote") {
    out.prompt = state.prompts[state.ri];
    const done = Object.keys(state.votes).length, live = liveIds(state, players);
    out.progress = { done, total: live.length };
    if (me.role === "host" || me.role === "tv") out.waiting = live.filter((id) => !(id in state.votes)).map((id) => nameOf(players, id));
    out.options = state.ids.filter((id) => id !== me.id).map((id) => ({ id, name: nameOf(players, id) }));
    out.mine = state.votes[me.id] || null;
    out.isPlayer = state.ids.includes(me.id);
  } else if (state.phase === "reveal") {
    out.last = state.last;
    out.you = me.id || null;
  } else if (state.phase === "final") out.scores = finalScores(state, players);
  return out;
}
export const getResults = (state) => results(state);

export function createBot(players, id) { return { player: { id, token: "", bot: true, name: newBotName(players, BOT_NAMES) } }; }
export function botMessages(state, players, bot) {
  if (state.phase !== "vote" || !state.ids.includes(bot.id) || bot.id in state.votes) return [];
  const others = state.ids.filter((id) => id !== bot.id);
  return [{ type: "vote", id: others[Math.floor(Math.random() * others.length)] }];
}
export const botDelay = () => 800 + Math.random() * 2500;
