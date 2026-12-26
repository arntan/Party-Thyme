# Party Thyme

Party Thyme is a multiplayer party-game app running on Cloudflare Workers and Durable Objects.

## Run the automated tests

Requires Node.js 20 or newer.

```sh
npm test
```

## Run a local playable build

1. Install Node.js 20+.
2. From the repository root, start the Cloudflare Worker locally:

```sh
npx wrangler@latest dev --ip 0.0.0.0
```

3. Open the local URL printed by Wrangler (normally `http://localhost:8787`).
4. Select **Host a Game**, choose a game, and keep the host page open.
5. On another device on the same Wi-Fi, open the same address using your computer's LAN IP and join with the room code. (Use the LAN IP instead of `localhost` on the second device.)
6. Try **Inconvenient Truths** for the main game, or **Contract Check** to exercise the second game adapter.

Wrangler runs the Worker and its Durable Object locally; no Cloudflare deployment is made by this command. The music files are served through the Worker gate configured in `wrangler.jsonc`.

## Campaign smoke test

- Create a room and join with at least three players for Inconvenient Truths.
- Start a normal game and finish it; verify the existing standalone flow still works.
- In the host lobby, start an optional campaign (try a preset and a custom length).
- Finish the first game and check that standings update.
- Choose the proposed next game or select another game, then start it.
- Verify the campaign history keeps the completed game's result and that the next game begins with the same player identities.
- Join during an active campaign and verify the new participant receives the median starting Campaign Points adjustment and does not score in a game already in progress.

## Current scope

The campaign/game-boundary work is on the `feature/platform-game-boundary-campaign` branch. It is not merged into `main` and this repository branch has not been deployed. The `Contract Check` game is a small second implementation used to exercise the game contract; it is not intended as a finished party game.

## Adding a game

1. Write the game module in `games/<id>.js` (see `games/contract.js` for what it must export).
2. Write its screens in `games/<id>.ui.html`: a `<style>` scoped to the game and a script that sets `GameUI["<id>"] = { hostScreen(), player(me, key), track(phase) }`.
3. Register it in `games/registry.js` and import its `.ui.html` in `games/ui-registry.js`.

The platform files (`host.html`, `play.html`, `common.html`, `worker.js`) must not name any game; `tests/game-boundary.test.js` enforces this.

## Browser smoke test

With `npx wrangler dev --port 8799` running, run `node e2e/smoke.mjs` (needs Playwright). It plays a 3-game campaign across both games and checks themes, ranks and labels.

## Telephone Pictionary

4 to 99 players plus the host device (100 people in the room), plus spectators who join any time.
Write a 5-field phrase, then the chain alternates draw / write and always ends with a drawing.
Two independent guessers see only the final drawing. Scoring is per matching field against the original phrase.

- Code: `games/telephone-pictionary.js` (logic) and `games/telephone-pictionary/` (assignment in `plan.js`, matching in `matching.js` + `dictionary.js`, scoring, drawing validation). UI: `games/telephone-pictionary.ui.html`.
- Adjective suggestions and accepted similar words come from `games/telephone-pictionary/data/adjectives.csv`. After editing it run `node scripts/build-adjectives.mjs` to regenerate `adjectives.js` (a test fails if they drift apart).
- Tests: `npm test`. Load test against a running `wrangler dev`: `node e2e/telephone-scale.mjs 99 0 http://127.0.0.1:8799`. Browser test: `node e2e/telephone-ui.mjs`.

## Party games (the quick five)

Five short games share a small helper kit (`games/party-kit/` for the server side, `games/party-kit.ui.html` for the screens). Each game still owns its own rules, state, screens and colours; the platform files do not name them.

| Game | Players | Idea | Colours |
| --- | --- | --- | --- |
| Most Likely To | 3 to 20 | Vote for who fits each prompt; points for votes and for voting with the crowd | charcoal / mint / coral |
| Comeback Kings | 3 to 20 | Write funny answers, two go head to head, the room votes | plum / hot pink / purple |
| Alien Among Us | 4 to 12 | One word clues, find the alien who does not know the place | indigo / lime / orange |
| Doodle Fibs | 3 to 12 | Draw a prompt, write fake titles, spot the real one | cocoa / tangerine / teal |
| Munch Mob | 2 to 8 | Step-based maze chase: pellets, ghosts, power pellets (about 0.6 s per move) | black / yellow / neon blue |

Tests: `npm test` covers every game with simulated players (`tests/party-*.test.js`). Browser check for one game against a running `wrangler dev`:
`node e2e/party-ui.mjs <game-id> [bots] [baseUrl] [outDir]` (checks palette, 16:9 host fit, phone portrait and landscape, final leaderboard, rematch, browser errors, and saves screenshots).
Not covered: real phones, real network latency, large rooms for Munch Mob (limited to 8 players by design).
