import { DurableObject } from "cloudflare:workers";
import indexPage from "./index.html";
import gamesPage from "./games.html";
import hostPage from "./host.html";
import playPage from "./play.html";
import common from "./common.html";

// Game registry: add a new game here. The platform only needs this metadata.
const GAMES = [
  {
    id: "inconvenient-truths",
    version: "0.1.0",
    name: "Inconvenient Truths",
    blurb: "Spot the real secret among the fakes, then work out who wrote each one.",
    minPlayers: 4,
  },
];

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ"; // no I, L or O
const EXPIRY = 4 * 60 * 60 * 1000; // rooms vanish after 4 hours of inactivity

const html = (page) =>
  new Response(page.replace("<!--COMMON-->", common), {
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
    if (/^\/host\/[A-Za-z]{4}$/.test(p)) return html(hostPage);
    if (/^\/(j|play)\/[A-Za-z]{4}$/.test(p)) return html(playPage);
    return new Response("Not found", { status: 404 });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null; // room state, saved to storage after every change
    this.sockets = new Map(); // socket -> { role, id }
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get("room")) || null;
    });
  }

  async save() {
    this.s.last = Date.now();
    await this.ctx.storage.put("room", this.s);
    await this.ctx.storage.setAlarm(this.s.last + EXPIRY);
  }

  async alarm() {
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
      this.s = { code, gameId, host: await sha(hostToken), status: "lobby", players: [] };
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
      game: { id: game.id, name: game.name, minPlayers: game.minPlayers },
      players: s.players.map((p) => ({ id: p.id, name: p.name, online: online.has(p.id) })),
    };
  }

  async onMsg(ws, raw) {
    if (typeof raw !== "string" || raw.length > 2000) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!this.s) return this.send(ws, { type: "ended" });
    if (m.type === "hello") return this.hello(ws, m);
    const me = this.sockets.get(ws);
    if (!me || me.role !== "host") return; // only the host can send controls
    const s = this.s;
    if (m.type === "start" && s.status === "lobby") {
      const game = GAMES.find((g) => g.id === s.gameId);
      if (s.players.length < game.minPlayers) return this.send(ws, { type: "error", msg: "Not enough players yet" });
      s.status = "playing";
    } else if (m.type === "lobby" && s.status !== "lobby") {
      s.status = "lobby";
    } else if (m.type === "kick" && s.status === "lobby") {
      s.players = s.players.filter((p) => p.id !== m.id);
      for (const [sock, x] of this.sockets) {
        if (x.role === "player" && x.id === m.id) {
          this.send(sock, { type: "error", fatal: true, msg: "You were removed from this room" });
          this.sockets.delete(sock);
        }
      }
    } else return;
    await this.save();
    this.broadcast();
  }

  async hello(ws, m) {
    const s = this.s;
    const token = String(m.token || "");
    if (m.role === "host") {
      if (!token || (await sha(token)) !== s.host) {
        return this.send(ws, { type: "error", fatal: true, msg: "This device is not the host of this room" });
      }
      this.sockets.set(ws, { role: "host" });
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
