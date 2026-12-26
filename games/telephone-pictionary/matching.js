// Deterministic phrase matching. No AI and no fuzzy typo matching: two words match only if they are equal
// after normalising, or if they are accepted variants (plural/tense, spelling, number, or a listed synonym).
import { SYNONYMS, SPELLINGS, NUMBERS, IRREGULAR } from "./dictionary.js";
import { ADJECTIVES } from "./adjectives.js";

// Lower-case, drop apostrophes, and ignore spaces and hyphens so "ice cream", "ice-cream" and "icecream" are one word.
export const squash = (s) => String(s ?? "").toLowerCase().replace(/['\u2019]/g, "").replace(/[\s\-]+/g, "");

// Every base form a word could have: itself, singular, and infinitive/stem forms.
export function forms(raw) {
  const w = squash(raw), out = new Set([w]);
  if (/^\d+$/.test(w) && Number(w) < NUMBERS.length) out.add(NUMBERS[Number(w)]);
  if (IRREGULAR[w]) out.add(IRREGULAR[w]);
  const add = (x) => { if (x.length >= 3) out.add(x); };
  const undouble = (x) => /([b-df-hj-np-tv-z])\1$/.test(x) ? x.slice(0, -1) : null;
  const strip = (suffix, fn) => { if (w.length > suffix.length + 2 && w.endsWith(suffix)) fn(w.slice(0, -suffix.length)); };
  strip("ies", (b) => add(b + "y"));
  strip("ves", (b) => { add(b + "f"); add(b + "fe"); });
  strip("es", (b) => add(b));
  strip("s", (b) => { if (!w.endsWith("ss")) add(b); });
  strip("ing", (b) => { add(b); add(b + "e"); const d = undouble(b); if (d) add(d); });
  strip("ied", (b) => add(b + "y"));
  strip("ed", (b) => { add(b); add(b + "e"); const d = undouble(b); if (d) add(d); });
  // British spellings: colour/color, flavour/flavor, organise/organize (not short words such as four, hour, sour).
  if (w.length >= 6 && /our/.test(w)) out.add(w.replace("our", "or"));
  if (/is(e|es|ed|ing)$/.test(w)) out.add(w.replace(/is(e|es|ed|ing)$/, "iz$1"));
  for (const f of [...out]) if (IRREGULAR[f]) out.add(IRREGULAR[f]);
  return out;
}

// Accepted-variant groups. A word belongs to every group it is listed in, and two words match when they share a group.
// Groups are NOT chained together: "cold" matches "chilly" (same row) but does not drift on to "calm" through "cool".
const general = new Map();
function addGroup(map, id, words) {
  for (const w of words) for (const f of forms(w)) { if (!map.has(f)) map.set(f, new Set()); map.get(f).add(id); }
}
SYNONYMS.forEach((g, i) => addGroup(general, "s" + i, g));
SPELLINGS.forEach((g, i) => addGroup(general, "p" + i, g));
NUMBERS.forEach((n, i) => addGroup(general, "n" + i, [String(i), n]));
// Adjective rows are one-directional: a word matches a preset adjective if it is in that preset's row (and vice versa).
// Two variants of the same preset do not match each other ("chilly" and "calm" are both listed under "cool", but are not alike).
const presetOf = new Map(), variantOf = new Map();
const mapAdd = (map, key, id) => { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(id); };
for (const [preset, variants] of Object.entries(ADJECTIVES)) {
  for (const f of forms(preset)) mapAdd(presetOf, f, preset);
  for (const v of variants) for (const f of forms(v)) mapAdd(variantOf, f, preset);
}
const viaPreset = (fa, fb) => { for (const x of fa) { const ps = presetOf.get(x); if (ps) for (const y of fb) { const vs = variantOf.get(y); if (vs) for (const p of ps) if (vs.has(p)) return true; } } return false; };

const share = (map, fa, fb) => {
  for (const x of fa) { const gx = map.get(x); if (!gx) continue; for (const y of fb) { const gy = map.get(y); if (gy) for (const id of gx) if (gy.has(id)) return true; } }
  return false;
};
// asAdjective: the row-by-row adjective list from data/adjectives.csv only applies to the adjective box.
export function wordsMatch(a, b, asAdjective = false) {
  const fa = forms(a), fb = forms(b);
  for (const x of fa) if (fb.has(x)) return true;
  return share(general, fa, fb) || (asAdjective && (viaPreset(fa, fb) || viaPreset(fb, fa)));
}

// The connector ("a", "the", "her"...) is a free word: it is carried forward locked and never scores.
export const LOCKED = 3;
// Compare a five-field phrase against the original: one boolean per field, null for the unscored connector.
export const matchFields = (fields, original) => original.map((o, i) => (i === LOCKED ? null : !!fields?.[i] && wordsMatch(fields[i], o, i === 0)));
