// Browser screens for every registered game, injected into the host and player pages.
// To add a game's screens: import its .ui.html here (one line) and register the game in registry.js.
import partyKit from "./party-kit.ui.html";
import inconvenientTruths from "./inconvenient-truths.ui.html";
import contractCheck from "./test-game.ui.html";
import telephonePictionary from "./telephone-pictionary.ui.html";
import mostLikelyTo from "./most-likely-to.ui.html";
import comebackKings from "./comeback-kings.ui.html";
import alienAmongUs from "./alien-among-us.ui.html";
import doodleFibs from "./doodle-fibs.ui.html";
import munchMob from "./munch-mob.ui.html";

export default [partyKit, inconvenientTruths, contractCheck, telephonePictionary, mostLikelyTo, comebackKings, alienAmongUs, doodleFibs, munchMob].join("\n");
