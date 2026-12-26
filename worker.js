import { DurableObject } from "cloudflare:workers";
import indexPage from "./index.html";
import gamesPage from "./games.html";
import hostPage from "./host.html";
import playPage from "./play.html";
import common from "./common.html";
import platformTheme from "./platform/theme.html";
import gameScreens from "./games/ui-registry.js";
import { getGame, listGames } from "./games/registry.js";
import { LENGTH_PRESETS, createCampaign, standings, proposeNextGame, addParticipant, recordCompletedGame } from "./platform/campaign.js";

const gameFor = getGame;
const publicGames = listGames();
const GAMES = publicGames;
const defaults = (game) => Object.fromEntries(game.settings.map((d) => [d.key, d.def]));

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
  new Response(page.replace("<!--COMMON-->", () => common + platformTheme + gameScreens).replace("initial-scale=1", "initial-scale=1,viewport-fit=cover"), {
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
      if (this.s && !this.s.g) this.s.g = gameFor(this.s.gameId)?.create() || null;
      // Large game payloads (such as drawings) live under their own keys so the room record stays small.
      this.savedBlobs = new Set();
      if (this.s?.g) {
        const stored = await ctx.storage.list({ prefix: "b:" });
        this.s.g.blobs = {};
        for (const [k, v] of stored) { this.s.g.blobs[k.slice(2)] = v; this.savedBlobs.add(k.slice(2)); }
      }
    });
  }

  async save() {
    this.s.last = Date.now();
    const { blobs, ...rest } = this.s.g || {};
    await this.ctx.storage.put("room", blobs === undefined ? this.s : { ...this.s, g: rest });
    if (blobs) {
      const writes = Object.keys(blobs).filter((id) => !this.savedBlobs.has(id));
      const drops = [...this.savedBlobs].filter((id) => !(id in blobs));
      await Promise.all([...writes.map((id) => this.ctx.storage.put("b:" + id, blobs[id])), ...drops.map((id) => this.ctx.storage.delete("b:" + id))]);
      writes.forEach((id) => this.savedBlobs.add(id)); drops.forEach((id) => this.savedBlobs.delete(id));
    }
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
      gameFor(s.gameId).advance(s.g, s.players, now); // a phase timer ran out
      this.recordCampaignGame();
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
      const game = gameFor(gameId);
      if (!game) return new Response("Unknown game", { status: 400 });
      const settings = game.validateConfig(defaults(game.manifest));
      this.s = { code, gameId, host: await sha(hostToken), status: "lobby", players: [], settings, g: game.create() };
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

  // Players allowed in the room. The host's own screen makes the 100th person when a game allows 100 (manifest.capacity).
  capacity() {
    const cap = gameFor(this.s.gameId).manifest.capacity;
    return cap ? cap - 1 : 50;
  }

  broadcast() {
    for (const [ws, me] of this.sockets) this.send(ws, this.view(me));
  }

  view(me) {
    const s = this.s;
    const game = gameFor(s.gameId).manifest;
    const online = new Set([...this.sockets.values()].filter((x) => x.role === "player").map((x) => x.id));
    return {
      type: "view",
      role: me.role,
      you: me.id || null,
      code: s.code,
      status: s.status,
      game: { id: game.id, name: game.name, blurb: game.blurb || "", settings: game.settings, ui: game.ui, minPlayers: game.minPlayers || 1 },
      settings: s.settings || defaults(game),
      now: Date.now(),
      g: gameFor(s.gameId).view(s.g, s.players, me),
      players: s.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, left: !!p.left, spectator: !!p.spectator, isHost: !!p.isHost, online: !!p.bot || (!p.left && online.has(p.id)) })),
      campaign: s.campaign ? {
        status: s.campaign.status, length: s.campaign.length,
        currentGame: s.campaign.currentGame, history: s.campaign.history,
        gameComplete: !!s.campaignGameRecorded, inGame: s.status === "playing" && !s.campaignGameRecorded,
        standings: standings(s.campaign), preferences: s.campaign.preferences,
        nextGame: s.campaign.status === "active" ? (s.campaign.proposedGameId || null) : null,
        gameCatalogue: publicGames.map(({ id, name }) => ({ id, name }))
      } : null,
    };
  }

  async onMsg(ws, raw) {
    if (typeof raw !== "string" || raw.length > 70000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!this.s) return this.send(ws, { type: "ended" });
    if (m.type === "hello") return this.hello(ws, m);
    const me = this.sockets.get(ws);
    if (!me) return;
    const s = this.s, host = me.role === "host", now = Date.now();
    if (m.type === "blob") { // a game decides who may fetch each large payload; nothing hidden is ever pushed in a view
      const data = gameFor(s.gameId).readBlob?.(s.g, s.players, me, String(m.id || ""));
      if (data) this.send(ws, { type: "blob", id: m.id, data });
      return;
    }
    let err;
    if (host && m.type === "campaignStart" && s.status === "lobby" && !s.campaign) {
      const length = Number(m.length || LENGTH_PRESETS.standard);
      if (!Number.isInteger(length) || length < 1 || length > 50) return;
      s.campaign = createCampaign({ id: rand(8), length, gameIds: [s.gameId], preferences: {
        preferVariety: m.preferVariety !== false,
        allowRepeats: m.allowRepeats === true,
        hostOverride: true,
        selectionPolicy: "host"
      } }, s.players.filter(p => !p.bot && !p.left && !p.spectator), now);
      s.campaign.status = "active";
    } else if (host && m.type === "start" && s.status === "lobby") {
      err = gameFor(s.gameId).begin(s.g, s.players, gameFor(s.gameId).validateConfig(s.settings), now);
      if (!err) { s.status = "playing"; this.botDone.clear(); s.campaignGameRecorded = false; s.currentGameParticipantIds = s.players.filter(p => !p.bot && !p.left && !p.spectator).map(p => p.id); }
    } else if (host && m.type === "setting" && s.status === "lobby") {
      const game = gameFor(s.gameId).manifest;
      const def = game.settings.find((d) => d.key === m.key);
      const val = Math.round(Number(m.value));
      if (!def || !Number.isFinite(val)) return;
      s.settings = { ...(s.settings || defaults(game)), [def.key]: Math.min(def.max, Math.max(def.min, val)) };
    } else if (host && m.type === "nextGame" && s.campaign?.status === "active" && gameFor(s.gameId).getResults(s.g, s.players)) {
      const requestedGameId = typeof m.gameId === "string" && m.gameId ? m.gameId : s.campaign.proposedGameId;
      if (m.gameId && !publicGames.some(game => game.id === m.gameId)) {
        err = "That game is not available in this campaign.";
      } else {
        const next = requestedGameId ? publicGames.find(game => game.id === requestedGameId) || null : null;
      if (!next) {
        s.campaign.status = "completed";
      } else {
        s.gameId = next.id;
        s.campaign.proposedGameId = null;
        s.settings = gameFor(next.id).validateConfig(defaults(gameFor(next.id).manifest));
        s.g = gameFor(next.id).create();
        s.status = "lobby";
        s.campaignGameRecorded = false;
        this.botDone.clear();
      }
      }
    } else if (host && m.type === "endCampaign" && s.campaign?.status === "active") {
      s.campaign.status = "ended";
    } else if (host && m.type === "again" && s.campaign) {
      // Campaign game results are immutable, even after the campaign ends.
      // Replaying here would make the visible game state disagree with its history.
      err = "Campaign games cannot be replayed. Start a new room to play again.";
    } else if (host && m.type === "again" && gameFor(s.gameId).getResults(s.g, s.players) && !s.campaign) {
      gameFor(s.gameId).reset(s.g);
      s.status = "lobby";
      this.botDone.clear();
    } else if (host && m.type === "lobby" && s.status !== "lobby" && !s.campaign) {
      s.status = "lobby";
      this.botDone.clear();
      gameFor(s.gameId).reset(s.g);
    } else if (host && m.type === "addbot" && s.status === "lobby") {
      const n = s.players.filter((p) => p.bot).length;
      if (n >= 8 || s.players.length >= this.capacity()) return;
      const id = rand(4);
      const bot = gameFor(s.gameId).createBot?.(s.players, id);
      if (!bot) return;
      s.players.push(bot.player);
      if (bot.secret) s.g.secrets[id] = bot.secret;
    } else if (host && m.type === "kick" && s.status === "lobby") {
      if (s.campaign?.status === "active") {
        const player = s.players.find(p => p.id === m.id);
        if (player && !player.bot) player.left = true;
        else s.players = s.players.filter(p => p.id !== m.id);
      } else {
        s.players = s.players.filter((p) => p.id !== m.id);
      }
      for (const [sock, x] of this.sockets) {
        if (x.role === "player" && x.id === m.id) {
          this.send(sock, { type: "error", fatal: true, msg: "You were removed from this room" });
          this.sockets.delete(sock);
        }
      }
    } else if (me.role === "player" && m.type === "leave" && (s.status === "lobby" || s.campaign?.status === "active")) {
      if (s.campaign?.status === "active") {
        // Keep the player record and campaign identity so a permanent leave does not erase progress.
        const player = s.players.find(p => p.id === me.id);
        if (player) player.left = true;
      } else {
        s.players = s.players.filter((p) => p.id !== me.id);
      }
      if (s.g.secrets) delete s.g.secrets[me.id];
      this.sockets.delete(ws);
    } else {
      // Game messages. Only one game exists so far; later this will pick the game by s.gameId.
      err = gameFor(s.gameId).handle(s.g, s.players, gameFor(s.gameId).validateConfig(s.settings), me, m, now);
    }
    if (typeof err === "string") this.send(ws, { type: "error", msg: err });
    if (s.campaign?.status === "active") for (const p of s.players) if (!p.bot && !p.left && !p.spectator) addParticipant(s.campaign, p); // a spectator who becomes a player joins the campaign
    this.recordCampaignGame();
    await this.save();
    this.broadcast();
    this.bots();
  }


  recordCampaignGame() {
    const s = this.s;
    if (!s?.campaign || s.campaign.status !== "active" || s.campaignGameRecorded) return;
    const game = gameFor(s.gameId);
    const results = game.getResults(s.g, s.players);
    if (!results) return;
    const eligible = new Set(s.currentGameParticipantIds || s.players.filter(p => !p.bot).map(p => p.id));
    results.placements = results.placements.filter(row => eligible.has(row.playerId) && !s.players.find(p => p.id === row.playerId)?.left);
    recordCompletedGame(s.campaign, {
      gameId: game.manifest.id, gameName: game.manifest.name,
      results, config: s.settings,
      participants: s.players.filter(p => eligible.has(p.id)),
      completedAt: Date.now()
    });
    s.campaignGameRecorded = true;
    s.campaign.proposedGameId = proposeNextGame(s.campaign, publicGames)?.id || null;
  }

  bots() {
    const s = this.s;
    if (!s || s.status !== "playing") return;
    const game = gameFor(s.gameId);
    if (!game.botMessages) return;
    for (const bot of s.players.filter(p => p.bot)) {
      const key = bot.id + s.g.phase + s.g.ri;
      if (this.botDone.has(key)) continue;
      const messages = game.botMessages(s.g, s.players, bot);
      if (!messages.length) continue;
      this.botDone.add(key);
      setTimeout(async () => {
        const current = this.s;
        if (!current || current.status !== "playing" || key !== bot.id + current.g.phase + current.g.ri) return;
        const config = game.validateConfig(current.settings);
        for (const message of messages) {
          game.handle(current.g, current.players, config, { role: "player", id: bot.id }, message, Date.now());
        }
        this.recordCampaignGame();
        await this.save();
        this.broadcast();
        this.bots();
      }, game.botDelay?.() || 2000);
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
        const lateAsSpectator = s.status !== "lobby" && gameFor(s.gameId).manifest.lateJoin === "spectator";
        if (s.status !== "lobby" && s.campaign?.status !== "active" && !lateAsSpectator) return this.send(ws, { type: "error", fatal: true, msg: "This game has already started" });
        if (s.players.length >= this.capacity()) return this.send(ws, { type: "error", fatal: true, msg: "This room is full" });
        if (s.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          return this.send(ws, { type: "error", msg: "That name is taken, try another" });
        }
        const secret = rand(16);
        p = { id: rand(4), token: await sha(secret), name };
        if (lateAsSpectator) p.spectator = true; // joined during a live game: watch now, play in the rematch
        s.players.push(p);
        if (s.campaign?.status === "active" && !p.spectator) addParticipant(s.campaign, p);
        this.send(ws, { type: "joined", token: secret });
      }
      p.left = false;
      if (m.hostToken && (await sha(String(m.hostToken))) === s.host) p.isHost = true; // this player is also the host
      this.sockets.set(ws, { role: "player", id: p.id });
    }
    await this.save();
    this.broadcast();
  }
}
