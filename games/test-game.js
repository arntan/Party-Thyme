// Deliberately small second game used to prove the platform contract is game-agnostic.
export const manifest = {
  id: "contract-check", version: "1.0.0", contractVersion: 1,
  name: "Contract Check", blurb: "A tiny test game for validating the game plug-in boundary.",
  minPlayers: 1, maxPlayers: 50,
  ui: { host: { kind: "scoreboard", title: "Contract test game" }, player: { kind: "scoreboard", action: { type: "score", label: "+1 point" } } },
  settings: [{ key: "target", label: "Target score", def: 10, min: 1, max: 100, step: 1 }]
};
export function create() { return { phase: "lobby", scores: {}, deadline: 0, start: 0 }; }
export function reset(state) { Object.assign(state, create()); }
export function validateConfig(config = {}) {
  const target = Number(config.target ?? 10);
  if (!Number.isInteger(target) || target < 1 || target > 100) throw new RangeError("target must be 1–100");
  return { target };
}
export function begin(state, players, config, now) {
  if (!players.length) return "At least one player is required";
  state.phase = "playing"; state.start = now; state.deadline = 0;
  state.scores = Object.fromEntries(players.map(p => [p.id, 0]));
}
export function advance(state) { state.phase = "final"; state.deadline = 0; }
export function handle(state, players, config, me, message) {
  if (me.role === "host" && message.type === "end" && state.phase !== "final") { advance(state); return; }
  if (me.role === "host" && message.type === "again" && state.phase === "final") { reset(state); return; }
  if (state.phase !== "playing" || me.role !== "player" || message.type !== "score") return;
  if (!players.some(p => p.id === me.id)) return;
  state.scores[me.id] = Math.min(config.target, (state.scores[me.id] || 0) + 1);
  if (state.scores[me.id] >= config.target) advance(state);
}
export function view(state, players, me) {
  const scores = players.map(p => ({ id: p.id, name: p.name, score: state.scores[p.id] || 0 }));
  return { phase: state.phase, start: state.start, deadline: state.deadline, scores, you: me.id || null };
}
export function getResults(state, players) {
  if (state.phase !== "final") return null;
  const ranked = players.map(p => ({ playerId: p.id, score: state.scores[p.id] || 0 })).sort((a,b)=>b.score-a.score);
  let place = 0, last = null;
  return { placements: ranked.map((p,i)=>{ if(last===null||p.score!==last)place=i+1;last=p.score;return {...p,place}; }) };
}
