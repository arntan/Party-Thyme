import { DurableObject } from "cloudflare:workers";
import indexPage from "./index.html";
import gamesPage from "./games.html";
import hostPage from "./host.html";
import playPage from "./play.html";
import common from "./common.html";
import * as truths from "./truths.js";

// Game registry: add a new game here. The platform only needs this metadata.
const GAMES = [
  {
    id: "inconvenient-truths",
    version: "0.1.0",
    name: "Inconvenient Truths",
    blurb: "Spot the real secret among the fakes, then work out who wrote each one.",
    settings: [
      { key: "fakeSecs", label: "Fake secret time (seconds)", def: 30, min: 5, max: 300, step: 5 },
      { key: "guessSecs", label: "Guessing and matching time (seconds)", def: 20, min: 5, max: 300, step: 5 },
      { key: "revealSecs", label: "Reveal and scores time (seconds)", def: 15, min: 5, max: 60, step: 5 },
      { key: "maxChars", label: "Secret length limit (characters)", def: 120, min: 20, max: 300, step: 10 },
    ],
  },
];
// Test bots: the host can add these in the lobby. They write secrets, fakes, votes and matches on their own.
const BOT_NAMES = ["Botty", "Beep", "Boop", "Sparky", "Robo", "Gizmo", "Pixel", "Widget"];
const BOT_SECRETS = ["I once cried at a dog food ad", "I have never seen a Star Wars film", "I sleep with a night light", "I can't whistle", "I talk to my plants", "I ate a whole cake alone once", "I still sleep with a stuffed toy", "I have a fear of pigeons"];
const BOT_FAKES = ["I got stuck in a lift for hours", "I am afraid of balloons", "I once met a famous singer", "I secretly love karaoke", "I have never ridden a bike", "I talk in my sleep", "I collect bottle caps", "I won a pie eating contest"];
const pick = (a) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
const defaults = (g) => Object.fromEntries(g.settings.map((d) => [d.key, d.def]));

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ"; // no I, L or O
const EXPIRY = 4 * 60 * 60 * 1000; // rooms vanish after 4 hours of inactivity

// Music: the four track files live in the "music" folder, which is only reachable through this gate.
// Only the game's own audio player may fetch them; opening the address directly in a browser gets a 404.
const TRACKS = ["lobby", "play", "reveal", "final"];
async function serveMusic(req, env, name) {
  const none = () => new Response("Not found", { status: 404 });
  const origin = new URL(req.url).origin;
  const EXTS = ["mp3", "m4a", "MP3", "M4A", "wav", "ogg"];
  const MIME = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg" };
  const find = async (n) => { // file names are case-sensitive, so also try "Lobby" and "LOBBY"
    for (const base of [n, n[0].toUpperCase() + n.slice(1), n.toUpperCase()]) {
      for (const ext of EXTS) {
        const r = await env.ASSETS.fetch(new Request(origin + "/" + base + "." + ext));
        if (r.ok) return { ext, buf: await r.arrayBuffer() };
      }
    }
    return null;
  };
  if (name === "check") { // a harmless status page: which tracks were found (open yoursite/m/check)
    const out = { musicFolderConnected: !!env.ASSETS };
    if (env.ASSETS) for (const t of TRACKS) { const f = await find(t); out[t] = f ? f.ext + ", " + (f.buf.byteLength / 1048576).toFixed(1) + " MB" : "MISSING"; }
    return new Response(JSON.stringify(out, null, 1), { headers: { "content-type": "application/json" } });
  }
  // Only the game's own audio player may fetch tracks; typing the address into a browser or a plain download tool gets a 404.
  const dest = req.headers.get("sec-fetch-dest"), site = req.headers.get("sec-fetch-site");
  const ref = req.headers.get("referer") || "";
  const fromGame = dest
    ? ["audio", "video", "empty"].includes(dest) && (!site || site === "same-origin")
    : ref.startsWith(origin + "/");
  if (!env.ASSETS || !TRACKS.includes(name) || !fromGame) return none();
  const f = await find(name);
  if (!f) return none();
  const file = f.buf, size = file.byteLength;
  const h = { "content-type": MIME[f.ext.toLowerCase()], "accept-ranges": "bytes", "cache-control": "private, max-age=3600" };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get("range") || ""); // Safari needs byte ranges to play audio
  if (!m) return new Response(file, { headers: { ...h, "content-length": String(size) } });
  const start = m[1] === "" ? Math.max(0, size - Number(m[2])) : Number(m[1]);
  const end = m[1] === "" || m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  if (start > end || start >= size) return new Response(null, { status: 416, headers: { "content-range": "bytes */" + size } });
  return new Response(file.slice(start, end + 1), {
    status: 206,
    headers: { ...h, "content-range": "bytes " + start + "-" + end + "/" + size, "content-length": String(end - start + 1) },
  });
}

const html = (page) =>
  new Response(page.replace("<!--COMMON-->", common).replace("initial-scale=1", "initial-scale=1,viewport-fit=cover"), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const rand = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (t) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))));
const room = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

export default {
  async fetch(req, env) {
    const p = new URL(req.url).pathname;
    let m;
    if (p === "/") return html(indexPage);
    if (p === "/games") return html(gamesPage);
    if ((m = p.match(/^\/m\/(lobby|play|reveal|final|check)$/))) return serveMusic(req, env, m[1]);
    if (p === "/api/games") return json(GAMES);
    if (p === "/api/rooms" && req.method === "POST") {
      const { gameId } = await req.json().catch(() => ({}));
      if (!GAMES.some((g) => g.id === gameId)) return json({ error: "Unknown game" }, 400);
      for (let i = 0; i < 8; i++) {
        const code = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => ALPHABET[b % ALPHABET.length]).join("");
        const hostToken = rand(16);
        const r = await room(env, code).fetch("https://room/init", {
          method: "POST",
          body: JSON.stringify({ code, gameId, hostToken }),
        });
        if (r.ok) return json({ code, hostToken });
      }
      return json({ error: "Please try again" }, 503);
    }
    if ((m = p.match(/^\/api\/rooms\/([A-Za-z]{4})$/))) return room(env, m[1].toUpperCase()).fetch("https://room/info");
    if ((m = p.match(/^\/ws\/([A-Za-z]{4})$/))) return room(env, m[1].toUpperCase()).fetch(req);
    if (/^\/(host|tv)\/[A-Za-z]{4}$/.test(p)) return html(hostPage);
    if (/^\/(j|play)\/[A-Za-z]{4}$/.test(p)) return html(playPage);
    return new Response("Not found", { status: 404 });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null; // room state, saved to storage after every change
    this.sockets = new Map(); // socket -> { role, id }
    this.botDone = new Set(); // which bot has already acted in which phase
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get("room")) || null;
      if (this.s && !this.s.g) this.s.g = truths.create();
    });
  }

  async save() {
    this.s.last = Date.now();
    await this.ctx.storage.put("room", this.s);
    await this.ctx.storage.setAlarm(this.nextAlarm());
  }

  nextAlarm() {
    const t = [this.s.last + EXPIRY];
    if (this.s.g.deadline) t.push(this.s.g.deadline);
    return Math.min(...t);
  }

  async alarm() {
    const s = this.s, now = Date.now();
    if (!s) return;
    if (s.g.deadline && now >= s.g.deadline) {
      truths.advance(s.g, s.players, now); // a phase timer ran out
      await this.save();
      this.broadcast();
      return this.bots();
    }
    if (now - s.last < EXPIRY) return this.ctx.storage.setAlarm(this.nextAlarm());
    for (const ws of this.sockets.keys()) {
      this.send(ws, { type: "ended" });
      try { ws.close(1000, "expired"); } catch {}
    }
    this.sockets.clear();
    await this.ctx.storage.deleteAll();
    this.s = null;
  }

  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/init") {
      if (this.s) return new Response("exists", { status: 409 });
      const { code, gameId, hostToken } = await req.json();
      this.s = { code, gameId, host: await sha(hostToken), status: "lobby", players: [], settings: defaults(GAMES.find((g) => g.id === gameId)), g: truths.create() };
      await this.save();
      return new Response("ok");
    }
    if (path === "/info") return json({ exists: !!this.s, gameId: this.s?.gameId, status: this.s?.status });
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a websocket", { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    server.addEventListener("message", (e) => this.onMsg(server, e.data));
    server.addEventListener("close", () => this.drop(server));
    server.addEventListener("error", () => this.drop(server));
    return new Response(null, { status: 101, webSocket: client });
  }

  send(ws, o) {
    try { ws.send(JSON.stringify(o)); } catch {}
  }

  drop(ws) {
    if (this.sockets.delete(ws) && this.s) this.broadcast();
  }

  broadcast() {
    for (const [ws, me] of this.sockets) this.send(ws, this.view(me));
  }

  view(me) {
    const s = this.s;
    const game = GAMES.find((g) => g.id === s.gameId);
    const online = new Set([...this.sockets.values()].filter((x) => x.role === "player").map((x) => x.id));
    return {
      type: "view",
      role: me.role,
      you: me.id || null,
      code: s.code,
      status: s.status,
      game: { id: game.id, name: game.name, settings: game.settings },
      settings: s.settings || defaults(game),
      now: Date.now(),
      g: truths.view(s.g, s.players, me),
      players: s.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, online: !!p.bot || online.has(p.id) })),
    };
  }

  async onMsg(ws, raw) {
    if (typeof raw !== "string" || raw.length > 2000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!this.s) return this.send(ws, { type: "ended" });
    if (m.type === "hello") return this.hello(ws, m);
    const me = this.sockets.get(ws);
    if (!me) return;
    const s = this.s, host = me.role === "host", now = Date.now();
    let err;
    if (host && m.type === "start" && s.status === "lobby") {
      err = truths.begin(s.g, s.players, s.settings || defaults(GAMES[0]), now);
      if (!err) { s.status = "playing"; this.botDone.clear(); }
    } else if (host && m.type === "setting" && s.status === "lobby") {
      const game = GAMES.find((g) => g.id === s.gameId);
      const def = game.settings.find((d) => d.key === m.key);
      const val = Math.round(Number(m.value));
      if (!def || !Number.isFinite(val)) return;
      s.settings = { ...(s.settings || defaults(game)), [def.key]: Math.min(def.max, Math.max(def.min, val)) };
    } else if (host && m.type === "lobby" && s.status !== "lobby") {
      s.status = "lobby";
      this.botDone.clear();
      truths.reset(s.g);
    } else if (host && m.type === "addbot" && s.status === "lobby") {
      const n = s.players.filter((p) => p.bot).length;
      if (n >= 8 || s.players.length >= 50) return;
      const id = rand(4);
      s.players.push({ id, token: "", bot: true, name: BOT_NAMES.find((b) => !s.players.some((p) => p.name === b)) || "Bot" + (n + 1) });
      s.g.secrets[id] = pick(BOT_SECRETS);
    } else if (host && m.type === "kick" && s.status === "lobby") {
      s.players = s.players.filter((p) => p.id !== m.id);
      for (const [sock, x] of this.sockets) {
        if (x.role === "player" && x.id === m.id) {
          this.send(sock, { type: "error", fatal: true, msg: "You were removed from this room" });
          this.sockets.delete(sock);
        }
      }
    } else if (me.role === "player" && m.type === "leave" && s.status === "lobby") {
      s.players = s.players.filter((p) => p.id !== me.id); // a host who switches to spectating leaves the player list
      delete s.g.secrets[me.id];
      this.sockets.delete(ws);
    } else {
      // Game messages. Only one game exists so far; later this will pick the game by s.gameId.
      err = truths.handle(s.g, s.players, s.settings || defaults(GAMES[0]), me, m, now);
    }
    if (typeof err === "string") this.send(ws, { type: "error", msg: err });
    await this.save();
    this.broadcast();
    this.bots();
  }

  botDelay() { return 1000 + Math.random() * 4000; }

  // Works out what a bot should do in the current phase.
  botMsgs(b) {
    const g = this.s.g, r = g.r;
    if (!r) return [];
    const isSubject = b.id === r.subject;
    if (g.phase === "fakes" && !isSubject && !r.fakes[b.id]) return [{ type: "fake", text: pick(BOT_FAKES) }];
    if (g.phase === "guess" && !(b.id in r.locked)) {
      const own = r.st.filter((x) => x.by !== b.id && !(isSubject && x.truth));
      const voted = isSubject || !own.length ? null : pick(own);
      const fakes = own.filter((x) => x !== voted);
      const cands = this.s.players.filter((p) => p.id !== b.id && p.id !== r.subject).sort(() => Math.random() - 0.5);
      return [...(voted ? [{ type: "vote", sid: voted.id }] : []), ...fakes.slice(0, cands.length).map((x, i) => ({ type: "match", sid: x.id, who: cands[i].id })), { type: "lock" }];
    }
    return [];
  }

  bots() {
    const s = this.s;
    if (!s || s.status !== "playing") return;
    for (const b of s.players.filter((p) => p.bot)) {
      const key = b.id + s.g.phase + s.g.ri;
      if (this.botDone.has(key)) continue;
      const msgs = this.botMsgs(b);
      if (!msgs.length) continue;
      this.botDone.add(key);
      setTimeout(async () => {
        const s2 = this.s;
        if (!s2 || s2.status !== "playing" || key !== b.id + s2.g.phase + s2.g.ri) return;
        const cfg = s2.settings || defaults(GAMES[0]);
        for (const m of msgs) truths.handle(s2.g, s2.players, cfg, { role: "player", id: b.id }, m, Date.now());
        await this.save();
        this.broadcast();
        this.bots();
      }, this.botDelay());
    }
  }

  async hello(ws, m) {
    const s = this.s;
    const token = String(m.token || "");
    if (m.role === "host") {
      if (!token || (await sha(token)) !== s.host) {
        return this.send(ws, { type: "error", fatal: true, msg: "This device is not the host of this room" });
      }
      this.sockets.set(ws, { role: "host" });
    } else if (m.role === "tv") {
      this.sockets.set(ws, { role: "tv" }); // read-only big-screen view, open to anyone with the room code
    } else {
      const h = token && (await sha(token));
      let p = h && s.players.find((x) => x.token === h);
      if (!p) {
        const name = String(m.nickname || "").trim().slice(0, 16);
        if (!name) return this.send(ws, { type: "need_name" });
        if (s.status !== "lobby") return this.send(ws, { type: "error", fatal: true, msg: "This game has already started" });
        if (s.players.length >= 50) return this.send(ws, { type: "error", fatal: true, msg: "This room is full" });
        if (s.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          return this.send(ws, { type: "error", msg: "That name is taken, try another" });
        }
        const secret = rand(16);
        p = { id: rand(4), token: await sha(secret), name };
        s.players.push(p);
        this.send(ws, { type: "joined", token: secret });
      }
      this.sockets.set(ws, { role: "player", id: p.id });
    }
    await this.save();
    this.broadcast();
  }
}
