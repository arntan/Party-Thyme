// Platform-owned campaign rules. Game modules only provide completed results.
export const LENGTH_PRESETS = Object.freeze({ quick: 3, standard: 5, extended: 7, marathon: 10 });
export const GAME_POINTS = Object.freeze([150,145,140,135,130,125,120,115,100]);

export function pointsForPlacements(placements) {
  if (!Array.isArray(placements)) throw new TypeError("placements must be an array");
  const groups = new Map();
  for (const item of placements) {
    if (!item || typeof item.playerId !== "string" || !Number.isInteger(item.place) || item.place < 1) {
      throw new TypeError("Each placement needs a playerId and positive integer place");
    }
    const ids = groups.get(item.place) || [];
    ids.push(item.playerId);
    groups.set(item.place, ids);
  }
  const result = {};
  for (const [place, ids] of groups) {
    // Tied players share the average of the positions they occupy.
    const raw = Array.from({ length: ids.length }, (_, i) => GAME_POINTS[Math.min(place + i - 1, GAME_POINTS.length - 1)]).reduce((a,b)=>a+b,0) / ids.length;
    const award = Math.round(raw / 5) * 5;
    for (const id of ids) result[id] = award;
  }
  return result;
}

export function createCampaign({ id, length = LENGTH_PRESETS.standard, gameIds = [], preferences = {} }, players = [], now = Date.now()) {
  if (!Number.isInteger(length) || length < 1 || length > 50) throw new RangeError("Campaign length must be between 1 and 50");
  const totals = Object.fromEntries(players.map(p => [p.id, 0]));
  return {
    id, status: "setup", length, gameIds: [...gameIds], currentGame: 0,
    preferences: { preferVariety: true, allowRepeats: false, hostOverride: true, selectionPolicy: "host", ...preferences },
    participants: Object.fromEntries(players.map(p => [p.id, { name: p.name, total: 0, gamesPlayed: 0, adjustments: [] }])),
    history: [], createdAt: now, updatedAt: now
  };
}

export function median(values) {
  if (!values.length) return 0;
  const a = [...values].sort((x,y)=>x-y), m = Math.floor(a.length/2);
  return a.length % 2 ? a[m] : (a[m-1] + a[m]) / 2;
}

export function addParticipant(campaign, player, now = Date.now()) {
  if (campaign.participants[player.id]) return campaign.participants[player.id];
  const existing = Object.values(campaign.participants).map(p => p.total);
  const starting = Math.round(median(existing) / 5) * 5;
  campaign.participants[player.id] = {
    name: player.name, total: starting, gamesPlayed: 0,
    adjustments: starting ? [{ type: "late-join-median", points: starting, at: now }] : []
  };
  campaign.updatedAt = now;
  return campaign.participants[player.id];
}

export function recordCompletedGame(campaign, { gameId, gameName, results, config = {}, participants = [], completedAt = Date.now() }) {
  if (campaign.status !== "active") throw new Error("Campaign is not active");
  if (campaign.history.length >= campaign.length) throw new Error("Campaign is already complete");
  const awards = pointsForPlacements(results.placements || []);
  const participantIds = new Set(participants.map(p => p.id));
  const rows = results.placements.map(p => ({ ...p, gamePoints: awards[p.playerId] || 0 }));
  for (const row of rows) {
    const p = campaign.participants[row.playerId];
    if (!p) continue;
    p.total += row.gamePoints;
    p.gamesPlayed += 1;
  }
  const entry = {
    sequence: campaign.history.length + 1, gameId, gameName, config: structuredClone(config),
    participants: [...participantIds], results: rows, completedAt
  };
  campaign.history.push(entry);
  campaign.currentGame = campaign.history.length;
  campaign.updatedAt = completedAt;
  if (campaign.currentGame >= campaign.length) campaign.status = "completed";
  return entry;
}

export function standings(campaign) {
  const rows = Object.entries(campaign.participants)
    .map(([playerId, p]) => ({ playerId, name: p.name, points: p.total, gamesPlayed: p.gamesPlayed, gamesRemaining: Math.max(0, campaign.length - p.gamesPlayed), adjustments: p.adjustments }))
    .sort((a,b) => b.points - a.points || a.name.localeCompare(b.name));
  // Players on equal points share a rank (1, 2, 2, 4).
  rows.forEach((row, i) => { row.rank = i && row.points === rows[i-1].points ? rows[i-1].rank : i + 1; });
  return rows;
}

export function proposeNextGame(campaign, catalogue, { overrideGameId = null } = {}) {
  if (campaign.history.length >= campaign.length) return null;
  if (overrideGameId) return catalogue.find(g => g.id === overrideGameId) || null;
  const played = campaign.history.map(h => h.gameId);
  const remaining = catalogue.filter(g => campaign.preferences.allowRepeats || !played.includes(g.id));
  if (!remaining.length) return campaign.preferences.allowRepeats && catalogue.length ? catalogue[0] : null;
  if (!campaign.preferences.preferVariety) return remaining[0];
  return remaining[Math.floor(Math.random() * remaining.length)];
}
