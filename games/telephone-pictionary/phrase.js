import { FIELD_LABELS, VOCAB } from "./vocab.js";
export const MAX_FIELD = 15;
const OK = /^[A-Za-z0-9][A-Za-z0-9'\- ]*$/;

// Returns { fields } with trimmed, single-spaced words, or { error }.
export function cleanFields(input) {
  if (!Array.isArray(input) || input.length !== FIELD_LABELS.length) return { error: "Fill in all five boxes" };
  const fields = [];
  for (let i = 0; i < FIELD_LABELS.length; i++) {
    if (typeof input[i] !== "string") return { error: "Fill in all five boxes" };
    const v = input[i].trim().replace(/\s+/g, " ");
    if (!v) return { error: FIELD_LABELS[i] + " is empty" };
    if (v.length > MAX_FIELD) return { error: FIELD_LABELS[i] + " is longer than " + MAX_FIELD + " characters" };
    if (!OK.test(v)) return { error: FIELD_LABELS[i] + " can only use letters, numbers, spaces, hyphens and apostrophes" };
    fields.push(v);
  }
  return { fields };
}
export const suggest = (rng) => VOCAB.map((list) => list[Math.floor(rng() * list.length)]);
export const suggestOne = (rng, i, not) => { const l = VOCAB[i].filter((w) => w !== not); return l[Math.floor(rng() * l.length)]; };
export const phraseText = (f) => f.join(" ");
