// Contract shared by platform adapters and game implementations.
// A game owns its state, configuration, messages, bot behaviour, presentation and result format.
export const GAME_CONTRACT_VERSION = 1;

export function validateGameModule(game) {
  const required = ["manifest", "create", "reset", "begin", "advance", "handle", "view", "getResults", "validateConfig"];
  const missing = required.filter(key => typeof game?.[key] !== "function" && key !== "manifest");
  if (!game?.manifest || typeof game.manifest.id !== "string" || !game.manifest.id) missing.unshift("manifest.id");
  if (missing.length) throw new TypeError("Invalid game module; missing: " + [...new Set(missing)].join(", "));
  if (game.manifest.contractVersion !== GAME_CONTRACT_VERSION) throw new Error("Unsupported game contract version");
  return true;
}
