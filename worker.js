import { DurableObject } from "cloudflare:workers";
import indexPage from "./index.html";
import hostPage from "./host.html";
import playPage from "./play.html";

// Edit these questions to make your own game. "answer" is the position of the
// right option, starting at 0 (0 = first option, 1 = second, and so on).
const QUESTIONS = [
  { q: "Which planet is known as the Red Planet?", options: ["Venus", "Mars", "Jupiter", "Mercury"], answer: 1 },
  { q: "How many legs does a spider have?", options: ["6", "8", "10", "12"], answer: 1 },
  { q: "What is the largest ocean on Earth?", options: ["Atlantic", "Indian", "Pacific", "Arctic"], answer: 2 },
];

const PAGES = { "/": indexPage, "/host": hostPage, "/play": playPage };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/ws/")) {
      const code = url.pathname.split("/")[2].toUpperCase().slice(0, 4);
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
    }
    const page = PAGES[url.pathname];
    if (page) {
      return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    return new Response("Not found", { status: 404 });
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.players = new Map(); // playerId -> { name, score, answer }
    this.sockets = new Map(); // socket -> { role, id }
    this.phase = "lobby"; // lobby | question | reveal | end
    this.qIndex = -1;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a websocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.addEventListener("message", (e) => this.onMessage(server, e.data));
    server.addEventListener("close", () => this.sockets.delete(server));
    server.addEventListener("error", () => this.sockets.delete(server));
    return new Response(null, { status: 101, webSocket: client });
  }

  onMessage(ws, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === "hello") {
      if (msg.role === "host") {
        this.sockets.set(ws, { role: "host" });
      } else if (msg.role === "player") {
        const name = String(msg.name || "").trim().slice(0, 20);
        if (!name) return;
        let id = msg.playerId;
        let p = id && this.players.get(id);
        if (!p) {
          if (this.players.size >= 20) return;
          id = crypto.randomUUID();
          p = { name, score: 0, answer: null };
          this.players.set(id, p);
        } else {
          p.name = name;
        }
        this.sockets.set(ws, { role: "player", id });
        ws.send(JSON.stringify({ type: "joined", playerId: id }));
      }
      return this.broadcast();
    }

    const meta = this.sockets.get(ws);
    if (!meta) return;

    if (meta.role === "host") {
      if (msg.type === "next" && (this.phase === "lobby" || this.phase === "reveal")) {
        this.qIndex++;
        for (const p of this.players.values()) p.answer = null;
        this.phase = this.qIndex >= QUESTIONS.length ? "end" : "question";
      } else if (msg.type === "reveal" && this.phase === "question") {
        const q = QUESTIONS[this.qIndex];
        for (const p of this.players.values()) if (p.answer === q.answer) p.score += 100;
        this.phase = "reveal";
      } else if (msg.type === "reset") {
        this.phase = "lobby";
        this.qIndex = -1;
        for (const p of this.players.values()) { p.score = 0; p.answer = null; }
      }
    } else if (meta.role === "player" && msg.type === "answer" && this.phase === "question") {
      const p = this.players.get(meta.id);
      const choice = Number(msg.choice);
      if (p && p.answer === null && Number.isInteger(choice) && choice >= 0 && choice < 4) {
        p.answer = choice;
      }
    }
    this.broadcast();
  }

  broadcast() {
    for (const ws of this.sockets.keys()) this.sendState(ws);
  }

  sendState(ws) {
    const meta = this.sockets.get(ws);
    const q = QUESTIONS[this.qIndex];
    const showQ = q && (this.phase === "question" || this.phase === "reveal");
    const players = [...this.players.values()]
      .map((p) => ({ name: p.name, score: p.score, answered: p.answer !== null }))
      .sort((a, b) => b.score - a.score);
    const msg = {
      type: "state",
      phase: this.phase,
      qIndex: this.qIndex,
      total: QUESTIONS.length,
      question: showQ ? { text: q.q, options: q.options } : null,
      correct: this.phase === "reveal" ? q.answer : null,
      players,
    };
    if (meta.role === "player") {
      const p = this.players.get(meta.id);
      msg.you = { answer: p.answer, score: p.score };
    }
    try { ws.send(JSON.stringify(msg)); } catch {}
  }
}
