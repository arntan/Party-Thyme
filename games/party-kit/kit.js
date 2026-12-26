// Shared helpers for the simple party games. This is not platform code: it only holds small pure functions that the
// games would otherwise each copy (random numbers, text cleaning, results). Each game still owns its rules and state.
export const isActive = (p) => !p.left && !p.spectator;
export const secs = (n) => n * 1000;

// Small deterministic random generator so a game can be replayed from a seed in tests.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffled(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const pick = (list, rng) => list[Math.floor(rng() * list.length)];

// Free text typed by a player: trimmed, single spaced, no control characters, at most `max` characters. "" when empty.
export function cleanText(s, max) {
  if (typeof s !== "string") return "";
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
// A single word (letters, numbers, hyphen, apostrophe). "" when it is not one.
export function cleanWord(s, max = 16) {
  const t = cleanText(s, 60);
  return /^[A-Za-z0-9][A-Za-z0-9'\-]*$/.test(t) && t.length <= max ? t : "";
}

// Participants that are still in the room.
export const liveIds = (state, players) => state.ids.filter((id) => { const p = players.find((x) => x.id === id); return p && !p.left; });
export const nameOf = (players, id) => players.find((p) => p.id === id)?.name || "?";

// Scores sorted high to low (ties by name) for the final screen.
export function finalScores(state, players) {
  return state.ids.map((id) => ({ id, name: nameOf(players, id), score: state.scores[id] || 0 })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
// getResults() for the platform: equal scores share a place.
export function results(state) {
  if (state.phase !== "final") return null;
  const ranked = state.ids.map((id) => ({ playerId: id, score: state.scores[id] || 0 })).sort((a, b) => b.score - a.score);
  let place = 0, last = null;
  return { placements: ranked.map((p, i) => { if (last === null || p.score !== last) place = i + 1; last = p.score; return { ...p, place }; }) };
}
export function addScore(state, id, n) { state.scores[id] = (state.scores[id] || 0) + n; }

// The part of a view every game shares: phase, step counter and the countdown the browser draws.
export const baseView = (state) => ({ phase: state.phase, ri: state.ri, deadline: state.deadline, start: state.start });

export function newBotName(players, names) {
  return names.find((n) => !players.some((p) => p.name === n)) || "Bot" + (players.filter((p) => p.bot).length + 1);
}
export const BOT_NAMES = ["Beep", "Boop", "Botty", "Sparky", "Zippy", "Gizmo", "Pixel", "Widget"];
