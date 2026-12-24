import test from "node:test";
import assert from "node:assert/strict";
import { shuffledRoles } from "./roles.js";
import { tallyVotes } from "./voting.js";
import { nextPhase, decideHanging, validatePlayerCount } from "./phases.js";
import { rewardForResult, dollarsToDiamonds, assertTransfer } from "./economy.js";

test("role distribution matches player count and always includes Don", () => {
  for (const count of [4, 5, 8, 12, 20, 40]) {
    const roles = shuffledRoles(count, () => 0.42);
    assert.equal(roles.length, count);
    assert.equal(roles.filter(role => role.key === "don").length, 1);
    assert.ok(roles.every(role => role.team !== "solo"));
  }
});

test("role distribution rejects unsupported player counts", () => {
  assert.throws(() => shuffledRoles(3));
  assert.throws(() => shuffledRoles(41));
});

test("vote tally detects a unique winner and ties", () => {
  assert.equal(tallyVotes([{ voterId: 1, targetId: 4 }, { voterId: 2, targetId: 4 }, { voterId: 3, targetId: 5 }]).winnerId, 4);
  assert.equal(tallyVotes([{ voterId: 1, targetId: 4 }, { voterId: 2, targetId: 5 }]).tied, true);
  assert.equal(tallyVotes([]).winnerId, null);
});

test("phase transitions follow configured game sequence", () => {
  assert.deepEqual(nextPhase("lobby", 0), { phase: "day", dayNumber: 1, durationSeconds: 150 });
  assert.equal(nextPhase("day", 1).phase, "voting");
  assert.equal(nextPhase("voting", 1).phase, "trial");
  assert.equal(nextPhase("trial", 1).phase, "night");
  assert.equal(nextPhase("night", 1).dayNumber, 2);
});

test("hanging requires more yes than no votes", () => {
  assert.equal(decideHanging(3, 2), true);
  assert.equal(decideHanging(2, 2), false);
  assert.equal(decideHanging(1, 2), false);
});

test("player count and economy validations", () => {
  assert.doesNotThrow(() => validatePlayerCount(4));
  assert.throws(() => validatePlayerCount(41));
  assert.equal(rewardForResult(true, false), 10);
  assert.equal(rewardForResult(false, false), 5);
  assert.equal(rewardForResult(true, true), 20);
  assert.equal(dollarsToDiamonds(2000), 2);
  assert.throws(() => dollarsToDiamonds(1500));
  assert.doesNotThrow(() => assertTransfer(1));
  assert.throws(() => assertTransfer(0));
});
