// Adapter exposing the existing Inconvenient Truths rules through the platform game contract.
import * as rules from "../truths.js";

export const manifest = {
  id: "inconvenient-truths", version: "0.1.0", contractVersion: 1,
  name: "Inconvenient Truths",
  blurb: "Spot the real secret among the fakes, then work out who wrote each one.",
  minPlayers: 3, maxPlayers: 50,
  settings: [
    { key: "fakeSecs", label: "Fake secret time (seconds)", def: 30, min: 5, max: 300, step: 5 },
    { key: "guessSecs", label: "Guessing and matching time (seconds)", def: 20, min: 5, max: 300, step: 5 },
    { key: "revealSecs", label: "Reveal and scores time (seconds)", def: 15, min: 5, max: 60, step: 5 },
    { key: "maxChars", label: "Secret length limit (characters)", def: 120, min: 20, max: 300, step: 10 }
  ]
};
export const create = rules.create;
export const reset = rules.reset;
export const begin = rules.begin;
export const advance = rules.advance;
export const handle = rules.handle;
export const view = rules.view;
export function validateConfig(config = {}) {
  const out = {};
  for (const field of manifest.settings) {
    const n = Number(config[field.key] ?? field.def);
    if (!Number.isFinite(n) || n < field.min || n > field.max || (n-field.min) % field.step !== 0) {
      throw new RangeError("Invalid setting: " + field.key);
    }
    out[field.key] = n;
  }
  return out;
}
export function getResults(state, players) {
  if (state.phase !== "final") return null;
  const ranked = players.map(p => ({ playerId: p.id, score: state.scores[p.id] || 0 }))
    .sort((a,b)=>b.score-a.score);
  let place = 0, last = null;
  return { placements: ranked.map((p,i) => {
    if (last === null || p.score !== last) place = i + 1;
    last = p.score;
    return { ...p, place };
  }) };
}
