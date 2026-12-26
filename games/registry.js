// Central game catalogue. The platform imports this registry, not individual game implementations.
// Adding a game requires registering its module here; room lifecycle and launcher code remain unchanged.
import * as inconvenientTruths from "./inconvenient-truths.js";
import * as contractCheck from "./test-game.js";
import * as telephonePictionary from "./telephone-pictionary.js";
import * as mostLikelyTo from "./most-likely-to.js";
import * as comebackKings from "./comeback-kings.js";
import * as alienAmongUs from "./alien-among-us.js";
import * as doodleFibs from "./doodle-fibs.js";
import * as munchMob from "./munch-mob.js";
import { validateGameModule } from "./contract.js";

const modules = [inconvenientTruths, contractCheck, telephonePictionary, mostLikelyTo, comebackKings, alienAmongUs, doodleFibs, munchMob];
for (const game of modules) validateGameModule(game);

const byId = new Map(modules.map(game => [game.manifest.id, game]));
// contract-check is the platform test game: registered (tests use it) but hidden from the launcher.
const visible = new Set(["inconvenient-truths", "telephone-pictionary", "most-likely-to", "comeback-kings", "alien-among-us", "doodle-fibs", "munch-mob"]);

export function getGame(id) {
  return byId.get(id) || null;
}

export function listGames() {
  return [...byId.values()].filter(game => visible.has(game.manifest.id)).map(game => game.manifest);
}
