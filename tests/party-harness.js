// Drives a game module the way the Worker does: bots act through botMessages, timers fire through advance().
import assert from "node:assert/strict";

export function room(mod, n, settings = {}) {
  const players = Array.from({ length: n }, (_, i) => ({ id: "p" + i, name: "Player" + i, bot: true }));
  const cfg = mod.validateConfig(settings);
  let now = 5_000_000;
  const r = {
    mod, players, cfg, state: mod.create(),
    get now() { return now; },
    begin() { return mod.begin(r.state, players, cfg, now); },
    send(id, m, role = "player") { return mod.handle(r.state, players, cfg, { role, id }, m, now); },
    view(id, role = "player") { return JSON.parse(JSON.stringify(mod.view(r.state, players, { role, id }))); },
    // let time pass until the next deadline and fire it
    tick() { if (!r.state.deadline) return false; now = Math.max(now, r.state.deadline); mod.advance(r.state, players, now); return true; },
  };
  return r;
}
// Everybody plays by the bot rules; players listed in `idle` never act. Stops at the final screen.
export function play(r, { idle = [], maxSteps = 20000, onStep } = {}) {
  let steps = 0;
  while (r.state.phase !== "final" && steps++ < maxSteps) {
    let acted = false;
    onStep?.(r);
    for (const p of r.players) {
      if (idle.includes(p.id)) continue;
      for (const m of r.mod.botMessages?.(r.state, r.players, p) || []) { const err = r.send(p.id, m); if (typeof err !== "string") acted = true; }
    }
    onStep?.(r);
    if (r.state.phase === "final") break;
    if (!acted || idle.length) { if (!r.tick()) break; }
  }
  assert.ok(steps < maxSteps, "game did not finish");
  return steps;
}
// Every kind of viewer can always get a view in the current phase, and it can be sent as JSON.
export function allViews(r) {
  const out = {};
  for (const role of ["host", "tv"]) out[role] = r.view("none", role);
  for (const p of r.players) out[p.id] = r.view(p.id);
  return out;
}
