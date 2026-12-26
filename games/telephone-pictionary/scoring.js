import { matchFields } from "./matching.js";

// Points per matching field at a chain step: step 1 = 10, then +2 for each later step. The original author scores 0.
export const pointsPerField = (step) => (step < 1 ? 0 : 10 + 2 * (step - 1));
// Spectator guesses: the spectator earns SPECTATOR_PER_FIELD points (kept in a separate, unranked tally) and
// CHAIN_PER_FIELD points per matching field are shared equally among the chain's contributors.
export const SPECTATOR_PER_FIELD = 5, CHAIN_PER_FIELD = 2;

// chain: { author, items: [{by, kind, fields?}], guesses: [{by, fields, no}], spec: [{by, fields}] }
// Returns every scored entry plus the per-player totals for this chain. Guessers take the steps after the last item.
export function scoreChain(chain) {
  const original = chain.items[0].fields;
  const entries = [];
  chain.items.forEach((it, idx) => {
    if (idx === 0 || it.kind !== "write") return;
    const match = matchFields(it.fields, original);
    entries.push({ by: it.by, role: "writer", step: idx, match, points: match.filter(Boolean).length * pointsPerField(idx) });
  });
  const base = chain.items.length - 1;
  for (const g of chain.guesses) {
    const step = base + g.no, match = matchFields(g.fields, original);
    entries.push({ by: g.by, role: "guesser", step, match, fields: g.fields, points: match.filter(Boolean).length * pointsPerField(step) });
  }
  const crew = chain.items.slice(1).map((it) => it.by);
  const spectators = [];
  const extra = {};
  for (const sg of chain.spec || []) {
    const match = matchFields(sg.fields, original), n = match.filter(Boolean).length;
    const total = n * CHAIN_PER_FIELD, shares = {};
    if (crew.length) {
      const each = Math.floor(total / crew.length);
      crew.forEach((id) => { shares[id] = (shares[id] || 0) + each; });
      shares[crew[crew.length - 1]] += total - each * crew.length; // remainder goes to the final contributor
    }
    for (const id in shares) extra[id] = (extra[id] || 0) + shares[id];
    spectators.push({ by: sg.by, fields: sg.fields, match, points: n * SPECTATOR_PER_FIELD, chainPoints: crew.length ? total : 0, shares });
  }
  const totals = {};
  for (const e of entries) totals[e.by] = (totals[e.by] || 0) + e.points;
  for (const id in extra) totals[id] = (totals[id] || 0) + extra[id];
  return { entries, spectators, totals, extra };
}
