import test from "node:test";
import assert from "node:assert/strict";
import * as campaign from "../platform/campaign.js";
import * as truths from "../games/inconvenient-truths.js";
import * as dummy from "../games/test-game.js";
import { validateGameModule } from "../games/contract.js";
import { getGame, listGames } from "../games/registry.js";

test("both game modules satisfy the contract", () => {
  assert.equal(validateGameModule(truths), true);
  assert.equal(validateGameModule(dummy), true);
  assert.equal(truths.manifest.ui.host.kind, "custom");
  assert.equal(dummy.manifest.ui.player.kind, "scoreboard");
});

test("campaign placement points follow the agreed schedule", () => {
  const awards = campaign.pointsForPlacements([
    { playerId: "a", place: 1 }, { playerId: "b", place: 2 },
    { playerId: "c", place: 8 }, { playerId: "d", place: 9 },
    { playerId: "e", place: 12 }
  ]);
  assert.deepEqual(awards, { a: 150, b: 145, c: 115, d: 100, e: 100 });
});

test("tied places share the average points for occupied positions", () => {
  const awards = campaign.pointsForPlacements([
    { playerId: "a", place: 1 }, { playerId: "b", place: 1 },
    { playerId: "c", place: 3 }
  ]);
  assert.deepEqual(awards, { a: 150, b: 150, c: 140 });
});

test("late joiners receive the median of all existing campaign totals", () => {
  const c = campaign.createCampaign({ id: "c1", length: 5 }, [
    { id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }
  ]);
  c.participants.a.total = 100;
  c.participants.b.total = 150;
  c.participants.c.total = 250;
  const p = campaign.addParticipant(c, { id: "d", name: "D" }, 1234);
  assert.equal(p.total, 150);
  assert.deepEqual(p.adjustments, [{ type: "late-join-median", points: 150, at: 1234 }]);
});

test("standings rank players and expose games remaining", () => {
  const c = campaign.createCampaign({ id: "c1", length: 5 }, [
    { id: "a", name: "A" }, { id: "b", name: "B" }
  ]);
  c.participants.a.total = 300;
  c.participants.a.gamesPlayed = 2;
  c.participants.b.total = 150;
  const rows = campaign.standings(c);
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[0].gamesRemaining, 3);
  assert.equal(rows[1].rank, 2);
});

test("completed games award points only to their recorded participants", () => {
  const c = campaign.createCampaign({ id: "c1", length: 3 }, [
    { id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }
  ]);
  c.status = "active";
  campaign.recordCompletedGame(c, {
    gameId: "contract-check", gameName: "Contract Check",
    participants: [{ id: "a" }, { id: "b" }],
    results: { placements: [{ playerId: "a", place: 1 }, { playerId: "b", place: 2 }] },
    completedAt: 5000
  });
  assert.equal(c.participants.a.total, 150);
  assert.equal(c.participants.b.total, 145);
  assert.equal(c.participants.c.total, 0);
  assert.equal(c.history[0].sequence, 1);
});

test("dummy game can start, accept player actions and report results", () => {
  const state = dummy.create(), players = [{ id: "p1", name: "One" }];
  dummy.begin(state, players, dummy.validateConfig({ target: 2 }), 1000);
  dummy.handle(state, players, { target: 2 }, { role: "player", id: "p1" }, { type: "score" });
  dummy.handle(state, players, { target: 2 }, { role: "player", id: "p1" }, { type: "score" });
  assert.equal(state.phase, "final");
  assert.deepEqual(dummy.getResults(state, players).placements[0], { playerId: "p1", score: 2, place: 1 });
});

test("game catalogue registers the dummy module (hidden) without changing platform routing", () => {
  assert.equal(getGame("contract-check"), dummy);
  assert.equal(getGame("inconvenient-truths"), truths);
  assert.ok(listGames().some(game => game.id === "inconvenient-truths"));
  assert.ok(!listGames().some(game => game.id === "contract-check"), "the test game is hidden from the launcher");
});


test("next-game selection respects variety and repeat preferences", () => {
  const catalogue = [
    { id: "a", name: "A" },
    { id: "b", name: "B" }
  ];
  const c = campaign.createCampaign({
    id: "c1", length: 4,
    preferences: { allowRepeats: false, preferVariety: true }
  });
  c.status = "active";
  c.history.push({ gameId: "a" });
  assert.equal(campaign.proposeNextGame(c, catalogue).id, "b");
  assert.equal(campaign.proposeNextGame(c, catalogue, { overrideGameId: "a" }).id, "a");
  assert.equal(campaign.proposeNextGame(c, catalogue, { overrideGameId: "missing" }), null);
});

test("campaign stops proposing games when its configured length is reached", () => {
  const c = campaign.createCampaign({ id: "c1", length: 1 });
  c.status = "active";
  c.history.push({ gameId: "a" });
  assert.equal(campaign.proposeNextGame(c, [{ id: "a" }]), null);
});


test("contract test game supports host end and replay controls", () => {
  const state = dummy.create();
  const players = [{ id: "p1", name: "One" }];
  const config = dummy.validateConfig({ target: 10 });
  dummy.begin(state, players, config, 1000);
  dummy.handle(state, players, config, { role: "host" }, { type: "end" }, 2000);
  assert.equal(state.phase, "final");
  dummy.handle(state, players, config, { role: "host" }, { type: "again" }, 3000);
  assert.equal(state.phase, "lobby");
  assert.deepEqual(state.scores, {});
});

test("standings give tied players the same rank and never leave a rank undefined", () => {
  const c = campaign.createCampaign({ id: "t", length: 3 }, [{id:"a",name:"Ann"},{id:"b",name:"Ben"},{id:"c",name:"Cat"},{id:"d",name:"Dee"}]);
  c.participants.a.total = 300; c.participants.b.total = 200; c.participants.c.total = 200; c.participants.d.total = 100;
  assert.deepEqual(campaign.standings(c).map(r => r.rank), [1, 2, 2, 4]);
});
