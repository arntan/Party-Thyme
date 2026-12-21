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
