// Inconvenient Truths: the rules. Pure logic, the platform (worker.js) calls these.
const rnd = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Speed bonus: up to +25% of base points, shrinking in a straight line to 0 when time is up.
const bonus = (base, at, [s, d]) => Math.round(base * 0.25 * Math.max(0, Math.min(1, (d - at) / (d - s))));

export function create() {
  return { phase: "lobby", cfg: null, secrets: {}, scores: {}, order: [], ri: -1, deadline: 0, start: 0, r: null };
}
export function reset(g) { Object.assign(g, create(), { secrets: g.secrets }); }

function go(g, phase, secs, now) { g.phase = phase; g.start = now; g.deadline = secs ? now + secs * 1000 : 0; }

function next(g, now) {
  g.ri++;
  if (g.ri >= g.order.length) { g.phase = "final"; g.deadline = 0; g.r = null; return; }
  g.r = { subject: g.order[g.ri], fakes: {}, st: [], votes: {}, match: {}, locked: {}, d: {}, ok: {}, t: {} };
  go(g, "intro", 5, now);
}

export function begin(g, players, cfg, now) {
  const ids = players.filter((p) => (g.secrets[p.id] || "").trim()).map((p) => p.id);
  if (!ids.length) return "At least one player needs to write a secret first";
  g.cfg = { ...cfg };
  g.scores = Object.fromEntries(players.map((p) => [p.id, 0]));
  g.order = shuffle(ids);
  g.ri = -1;
  next(g, now);
}

function tally(g) {
  const r = g.r, add = (id, n) => { r.d[id] = (r.d[id] || 0) + n; g.scores[id] = (g.scores[id] || 0) + n; };
  for (const [pid, v] of Object.entries(r.votes)) {
    const s = r.st.find((x) => x.id === v.sid);
    if (s.truth) add(pid, 200 + bonus(200, v.at, r.t.truth)); else add(s.by, 50);
  }
  for (const [pid, mm] of Object.entries(r.match)) {
    const base = pid === r.subject ? 200 : 100, at = r.locked[pid] ?? r.t.match[1];
    for (const [sid, who] of Object.entries(mm)) {
      const s = r.st.find((x) => x.id === sid);
      if (s && !s.truth && s.by === who) { add(pid, base + bonus(base, at, r.t.match)); r.ok[pid] = (r.ok[pid] || 0) + 1; }
    }
  }
}

// Moves to the next phase (called when everyone is done, the timer ends, or the host skips).
export function advance(g, players, now) {
  const r = g.r, c = g.cfg;
  if (g.phase === "intro") go(g, "fakes", c.fakeSecs, now);
  else if (g.phase === "fakes") {
    const f = Object.entries(r.fakes);
    if (!f.length) { r.skipped = true; go(g, "reveal", 5, now); return; }
    const truth = (g.secrets[r.subject] || "").trim() || "(no secret)";
    r.st = shuffle([{ text: truth, truth: true }, ...f.map(([by, text]) => ({ text, by }))]).map((x, i) => ({ ...x, id: "s" + i }));
    go(g, "truth", c.truthSecs, now); r.t.truth = [now, g.deadline];
  } else if (g.phase === "truth") { go(g, "match", c.matchSecs, now); r.t.match = [now, g.deadline]; }
  else if (g.phase === "match") { tally(g); go(g, "reveal", c.revealSecs || 15, now); }
  else if (g.phase === "reveal") next(g, now);
}

// Handles one message from the host or a player. Returns an error string to show, or nothing.
export function handle(g, players, cfg, me, m, now) {
  const r = g.r, subj = r && r.subject, pid = me.id;
  if (me.role === "host") {
    if (m.type === "next" && r && g.phase !== "final") advance(g, players, now);
    else if (m.type === "skip" && r) next(g, now);
    else if (m.type === "end" && g.phase !== "lobby") { g.phase = "final"; g.deadline = 0; g.r = null; }
    else if (m.type === "again" && g.phase === "final") reset(g);
    return;
  }
  if (!pid) return;
  if (m.type === "secret") {
    if (g.phase === "lobby" || g.order.indexOf(pid) > g.ri || (pid === subj && (g.phase === "intro" || g.phase === "fakes"))) {
      g.secrets[pid] = String(m.text || "").slice(0, cfg.maxChars);
    }
  } else if (m.type === "fake" && g.phase === "fakes" && pid !== subj && !r.fakes[pid]) {
    const t = String(m.text || "").trim().slice(0, g.cfg.maxChars);
    if (!t) return "Write something first";
    r.fakes[pid] = t;
    if (players.filter((p) => p.id !== subj).every((p) => r.fakes[p.id])) advance(g, players, now);
  } else if (m.type === "vote" && g.phase === "truth" && pid !== subj && !r.votes[pid]) {
    const s = r.st.find((x) => x.id === m.sid);
    if (!s || s.by === pid) return;
    r.votes[pid] = { sid: s.id, at: now };
    if (players.filter((p) => p.id !== subj).every((p) => r.votes[p.id])) advance(g, players, now);
  } else if (m.type === "match" && g.phase === "match" && !(pid in r.locked)) {
    const s = r.st.find((x) => x.id === m.sid);
    if (!s || s.truth || s.by === pid) return;
    const a = (r.match[pid] ||= {});
    if (m.who === null) delete a[s.id];
    else {
      if (m.who === pid || m.who === subj || !players.some((p) => p.id === m.who)) return;
      for (const k in a) if (a[k] === m.who) delete a[k];
      a[s.id] = m.who;
    }
  } else if (m.type === "lock" && g.phase === "match" && !(pid in r.locked)) {
    r.locked[pid] = now;
    if (players.filter((p) => r.st.some((x) => !x.truth && x.by !== p.id)).every((p) => p.id in r.locked)) advance(g, players, now);
  }
}

// What each viewer is allowed to see. Secrets and authors leave the server only at the reveal.
export function view(g, players, me) {
  const r = g.r, pid = me.id, nm = (id) => players.find((p) => p.id === id)?.name || "?";
  const scores = players.map((p) => ({ id: p.id, name: p.name, score: g.scores[p.id] || 0 })).sort((a, b) => b.score - a.score);
  const v = { phase: g.phase, deadline: g.deadline, start: g.start, ri: g.ri, total: g.order.length, scores, need: players.length - 1 };
  if (g.phase === "lobby") v.ready = players.filter((p) => (g.secrets[p.id] || "").trim()).map((p) => p.id);
  if (pid) v.secret = g.secrets[pid] || "";
  if (!r) return v;
  v.subject = { id: r.subject, name: nm(r.subject) };
  if (g.phase === "fakes") { v.done = Object.keys(r.fakes).length; v.mine = r.fakes[pid]; }
  if (g.phase === "truth") {
    v.st = r.st.map((x) => ({ id: x.id, text: x.text, mine: x.by === pid }));
    v.done = Object.keys(r.votes).length; v.voted = r.votes[pid]?.sid;
  }
  if (g.phase === "match") {
    v.st = r.st.filter((x) => !x.truth && x.by !== pid).map((x) => ({ id: x.id, text: x.text }));
    v.cands = players.filter((p) => p.id !== pid && p.id !== r.subject).map((p) => ({ id: p.id, name: p.name }));
    v.assign = r.match[pid] || {}; v.locked = pid in r.locked; v.done = Object.keys(r.locked).length;
  }
  if (g.phase === "reveal") {
    v.skipped = !!r.skipped;
    v.st = r.st.map((x) => ({
      text: x.text, truth: !!x.truth, by: x.by && nm(x.by),
      voters: Object.entries(r.votes).filter(([, q]) => q.sid === x.id).map(([id]) => nm(id)),
    }));
    v.d = players.filter((p) => r.d[p.id]).map((p) => ({ name: p.name, d: r.d[p.id] }));
    v.mine = r.d[pid] || 0;
  }
  return v;
}
