// Adapter exposing the existing Inconvenient Truths rules through the platform game contract.
import * as rules from "../truths.js";

export const manifest = {
  id: "inconvenient-truths", version: "0.1.0", contractVersion: 1,
  name: "Inconvenient Truths",
  blurb: "Spot the real secret among the fakes, then work out who wrote each one.",
  minPlayers: 3, maxPlayers: 50,
  ui: { host: { kind: "custom" }, player: { kind: "custom" } },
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

const BOT_NAMES = ["Botty", "Beep", "Boop", "Sparky", "Robo", "Gizmo", "Pixel", "Widget"];
const BOT_SECRETS = ["I once cried at a dog food ad", "I have never seen a Star Wars film", "I sleep with a night light", "I can't whistle", "I talk to my plants", "I ate a whole cake alone once", "I still sleep with a stuffed toy", "I have a fear of pigeons"];
const BOT_FAKES = ["I got stuck in a lift for hours", "I am afraid of balloons", "I once met a famous singer", "I secretly love karaoke", "I have never ridden a bike", "I talk in my sleep", "I collect bottle caps", "I won a pie eating contest"];
const pick = (a) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
export function createBot(players, id) {
  const n = players.filter(p => p.bot).length;
  const name = BOT_NAMES.find(b => !players.some(p => p.name === b)) || "Bot" + (n + 1);
  return { player: { id, token: "", bot: true, name }, secret: pick(BOT_SECRETS) };
}
export function botMessages(state, players, bot) {
  const r = state.r;
  if (!r) return [];
  const isSubject = bot.id === r.subject;
  if (state.phase === "fakes" && !isSubject && !r.fakes[bot.id]) return [{ type: "fake", text: pick(BOT_FAKES) }];
  if (state.phase === "guess" && !(bot.id in r.locked)) {
    const own = r.st.filter(x => x.by !== bot.id && !(isSubject && x.truth));
    const voted = isSubject || !own.length ? null : pick(own);
    const fakes = own.filter(x => x !== voted);
    const candidates = players.filter(p => p.id !== bot.id && p.id !== r.subject).sort(() => Math.random() - 0.5);
    return [...(voted ? [{ type: "vote", sid: voted.id }] : []), ...fakes.slice(0, candidates.length).map((x,i)=>({type:"match",sid:x.id,who:candidates[i].id})), {type:"lock"}];
  }
  return [];
}
export function botDelay() { return 1000 + Math.random() * 4000; }
