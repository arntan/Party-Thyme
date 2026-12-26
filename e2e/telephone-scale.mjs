// Protocol-level load test against a running Worker (npx wrangler dev --port 8799): many real WebSocket clients play a whole game.
// usage: node e2e/telephone-scale.mjs [players] [spectators] [baseUrl]
const N = Number(process.argv[2] || 8), SPEC = Number(process.argv[3] || 0), BASE = process.argv[4] || "http://127.0.0.1:8799";
const WS = BASE.replace(/^http/, "ws");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [], log = (...a) => console.log(...a);
const check = (ok, msg) => { log((ok ? "PASS " : "FAIL ") + msg); if (!ok) problems.push(msg); };

const { code, hostToken } = await (await fetch(BASE + "/api/rooms", { method: "POST", body: JSON.stringify({ gameId: "telephone-pictionary" }) })).json();
const DRAW = JSON.stringify({ w: 800, h: 600, s: [[1, 8, 10, 10, 300, 300, 500, 200]] });
const WORDS = ["tiny", "dinosaur", "riding", "a", "bicycle"];

class Client {
  constructor(role, name) { this.role = role; this.name = name; this.view = null; this.errors = []; this.done = new Set(); this.blobs = {}; this.sent = 0; }
  open(token = this.token) {
    return new Promise((res) => {
      const ws = (this.ws = new WebSocket(`${WS}/ws/${code}`));
      ws.onopen = () => { ws.send(JSON.stringify({ type: "hello", role: this.role === "host" ? "host" : this.role === "tv" ? "tv" : "player", token: this.role === "host" ? hostToken : token || "", nickname: this.name })); res(); };
      ws.onmessage = (e) => this.onMsg(JSON.parse(e.data));
    });
  }
  send(o) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  onMsg(m) {
    if (m.type === "joined") this.token = m.token;
    else if (m.type === "error") this.errors.push(m.msg);
    else if (m.type === "blob") this.blobs[m.id] = m.data;
    else if (m.type === "view") { this.view = m; if (this.role === "player" && this.auto) this.act(); }
  }
  act() {
    const my = this.view.g.my;
    if (!my || this.done.has(my.id)) return;
    this.done.add(my.id);
    if (my.src && my.src.type === "draw") this.send({ type: "blob", id: my.src.ref });
    setTimeout(() => {
      if (my.kind === "draw") this.send({ type: "submit", data: DRAW });
      else this.send({ type: "submit", fields: this.view.g.ri === 0 ? my.suggest : WORDS });
      this.sent++;
    }, 20);
  }
}
const host = new Client("host", "host");
await host.open();
const players = [];
for (let i = 0; i < N; i++) { const c = new Client("player", "P" + i); c.auto = true; await c.open(""); players.push(c); if (i % 20 === 19) await sleep(50); }
await sleep(800);
const lobby = host.view;
check(lobby.players.length === N, `${N} players joined (host sees ${lobby.players.length})`);
check(lobby.g.est && lobby.g.est[2] && lobby.g.est[2].totalMin > 0, "lobby shows estimated duration per preset: " + JSON.stringify(Object.fromEntries(Object.entries(lobby.g.est).map(([k, v]) => [k, v && v.totalMin + "min"]))));
const extra = new Client("player", "Over"); extra.auto = false;
if (N >= 99) { await extra.open(""); await sleep(300); check(extra.errors.some((e) => /full/.test(e)), "the 100th device is refused (room full)"); }
players[0].auto = false; // this player stalls so the game stays in round 1 while we inspect it
host.send({ type: "start" });
await sleep(1200);
check(host.view.status === "playing", "game started");
// speed things up: rounds end as soon as everyone has submitted; shorten timers for any stragglers
for (const k of ["write", "draw", "guess"]) for (let i = 0; i < 8; i++) host.send({ type: "adjust", kind: k, delta: -30 });
// spectators join mid game
const spectators = [];
for (let i = 0; i < SPEC; i++) { const c = new Client("player", "Watcher" + i); c.auto = true; await c.open(""); spectators.push(c); }
await sleep(500);
if (SPEC) check(host.view.players.filter((p) => p.spectator).length === SPEC, "mid-game joiners became spectators");
// host sees no hidden content during play
const leak = JSON.stringify(host.view.g);
check(!/"fields"|"ref"|"suggest"/.test(leak), "host view carries no phrases or drawings during play"); if (/"fields"|"ref"|"suggest"/.test(leak)) log(leak.slice(0, 400));
// one player drops and reconnects mid game: their turn is still there with the same task
const dropper = players[1]; const before = dropper.view.g.my && dropper.view.g.my.id; dropper.ws.close(); await sleep(300); await dropper.open(dropper.token); await sleep(500);
check(!!dropper.view.g.my ? dropper.view.g.my.id === before : true, "reconnected player keeps their turn (task " + before + ")");
// pause for a moment, then resume
host.send({ type: "pause" }); await sleep(500);
check(host.view.g.paused === true && host.view.g.deadline === 0, "pause freezes the countdown");
host.send({ type: "resume" }); await sleep(300);
check(host.view.g.deadline > Date.now() - 1000, "resume restores the countdown");
players[0].auto = true; players[0].act();
let t0 = Date.now(), lastPhase = "";
while (Date.now() - t0 < 600000) {
  await sleep(500);
  const g = host.view.g;
  if (g.phase !== lastPhase) { lastPhase = g.phase; log("phase:", g.phase, "round", g.ri + 1, "/", g.rounds); }
  if (g.phase === "reveal") host.send({ type: "revCtl", action: "skip" });
  if (g.phase === "final") break;
}
const g = host.view.g;
check(g.phase === "final", "game reached the final leaderboard in " + Math.round((Date.now() - t0) / 1000) + "s");
check(g.scores && g.scores.length === N, "leaderboard lists exactly the " + N + " players (spectators excluded)");
const names = new Set(g.scores.map((s) => s.name)); check(![...names].some((n) => n.startsWith("Watcher")), "no spectator on the leaderboard");
log("scores sample:", JSON.stringify(g.scores.slice(0, 3)), "spectator tally:", JSON.stringify((g.watchers || []).slice(0, 2)));
const errs = [...players, ...spectators].flatMap((c) => c.errors);
log("client errors:", errs.length ? [...new Set(errs)].join(" | ") : "none");
// rematch in the same room
host.send({ type: "again" }); await sleep(600);
check(host.view.g.phase === "lobby" && host.view.status === "lobby", "rematch returns to the lobby with the same players (" + host.view.players.length + ")");
if (SPEC) { spectators[0].send({ type: "role", spectator: false }); await sleep(400); check(host.view.players.find((p) => p.name === "Watcher0").spectator === false, "a spectator opted in as a player for the rematch"); }
for (const c of [host, ...players, ...spectators]) c.ws.close();
if (problems.length) { log("\n" + problems.length + " problem(s)"); process.exit(1); }
log("\nAll good");
