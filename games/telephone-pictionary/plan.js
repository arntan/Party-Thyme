import { makeRng, shuffled } from "./rng.js";

export const GUESSERS = 2; // independent guessers per chain (rounds at the end of the game)
export const MIN_PLAYERS = GUESSERS + 2; // author + at least one drawing + the independent guessers
export const PRESETS = {
  1: { name: "Fast", write: 30, draw: 30, guess: 20, chain: 5 },
  2: { name: "Normal", write: 45, draw: 45, guess: 30, chain: 7 },
  3: { name: "Relaxed", write: 60, draw: 75, guess: 45, chain: 9 },
};
// Seconds per reveal step. Big rooms have many chains, so the reveal speeds up (never below 45% of the normal pace).
const revealScale = (chains) => Math.max(0.45, Math.min(1, 14 / chains));
export const revealItem = (chains) => 4.5 * revealScale(chains);
export const revealSummary = (chains) => 14 * revealScale(chains);

// Number of drawing/writing steps after the original phrase. Always odd, so every chain ends with a drawing,
// and never more than the players available (each chain needs the author, its contributors and its guessers).
export function chainLength(preset, players) {
  const cap = Math.min(PRESETS[preset].chain, players - 1 - GUESSERS);
  return cap % 2 ? cap : cap - 1;
}

// Round plan: round 0 writes the phrase, rounds 1..L alternate draw/write, then GUESSERS guessing rounds.
export function roundKinds(L) {
  const kinds = ["write"];
  for (let r = 1; r <= L; r++) kinds.push(r % 2 ? "draw" : "write");
  for (let g = 0; g < GUESSERS; g++) kinds.push("guess");
  return kinds;
}

// Fair assignment. Players sit in a shuffled ring. In round r, the player at seat i works on the chain whose author sits
// `offsets[r-1]` seats before them. Offsets are distinct and non-zero, so:
//  - nobody ever works on their own chain,
//  - nobody works on the same chain twice (so independent guessers have never seen it),
//  - every player works on exactly one chain per round,
//  - every chain gets a different set of people (ring neighbours differ by chain).
export function assign(playerIds, preset, seed) {
  const rng = makeRng(seed);
  const order = shuffled(playerIds, rng), P = order.length;
  const L = chainLength(preset, P), kinds = roundKinds(L);
  const offsets = shuffled(Array.from({ length: P - 1 }, (_, i) => i + 1), rng).slice(0, kinds.length - 1);
  return { order, offsets, L, kinds };
}

export const chainFor = (P, seat, round, offsets) => (round === 0 ? seat : (((seat - offsets[round - 1]) % P) + P) % P);
export const seatFor = (P, chain, round, offsets) => (round === 0 ? chain : (chain + offsets[round - 1]) % P);

// Estimated running time in minutes for each preset with this many players (timers at their full length).
export function estimate(activePlayers, time = null) {
  const out = {};
  for (const key of Object.keys(PRESETS)) {
    const p = PRESETS[key];
    if (activePlayers < MIN_PLAYERS) { out[key] = null; continue; }
    const L = chainLength(key, activePlayers), kinds = roundKinds(L), t = time && Number(key) === time.pace ? time : p;
    let secs = 0;
    for (const k of kinds) secs += t[k];
    const reveal = activePlayers * ((L + 1) * revealItem(activePlayers) + revealSummary(activePlayers) + 3);
    out[key] = { name: p.name, chain: L, rounds: kinds.length, playMin: Math.round(secs / 60), revealMin: Math.round(reveal / 60), totalMin: Math.max(1, Math.round((secs + reveal) / 60)) };
  }
  return out;
}
