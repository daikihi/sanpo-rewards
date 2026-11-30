import { describe, expect, it } from "vitest";
import {
  applyExpenseToWalk,
  calculateTrackDistanceKm,
  estimateFareFromKm,
  evaluateRule,
  summarizeWalks,
} from "./calculator";
import { DEFAULT_RULES } from "./presets";
import { WalkInput } from "./types";

const baseWalk: WalkInput = {
  id: "w-1",
  date: "2026-11-30",
  title: "テストウォーク",
  plannedFareYen: 1200,
  actualFareYen: 200,
  sustenanceCostYen: 180,
  rewardSpentYen: 0,
  distanceKm: 10,
  steps: 14000,
  durationMinutes: 120,
  detourCount: 2,
};

describe("distance-based fare draft & live reward balance sync", () => {
  it("calculates draft planned fare from distance and yen/km unit rate", () => {
    expect(estimateFareFromKm(8.5, 65)).toBe(553);
    expect(estimateFareFromKm(10, 80)).toBe(800);
    expect(estimateFareFromKm(0, 65)).toBe(0);
    expect(estimateFareFromKm(-3, 65)).toBe(0);
  });

  it("updates reward remaining balance and evaluated rule cards immediately when reward expense is logged", () => {
    const beforeSummary = summarizeWalks([baseWalk]);
    expect(beforeSummary.rewardRemainingYen).toBe(1000);

    const instant500 = DEFAULT_RULES.find((r) => r.id === "instant-500")!;
    const accumulate1000 = DEFAULT_RULES.find((r) => r.id === "accumulate-unit")!;
    const distance5km = DEFAULT_RULES.find((r) => r.id === "distance-5km")!;

    expect(evaluateRule(instant500, beforeSummary).integerUnits).toBe(2);
    expect(evaluateRule(accumulate1000, beforeSummary).integerUnits).toBe(1);
    expect(evaluateRule(distance5km, beforeSummary).integerUnits).toBe(2);

    // Record 350 yen reward spent
    const afterReward = applyExpenseToWalk(baseWalk, "reward", 350);
    const afterSummary = summarizeWalks([afterReward]);
    expect(afterSummary.rewardSpentYen).toBe(350);
    expect(afterSummary.rewardRemainingYen).toBe(650);
    expect(afterSummary.sustenanceCostYen).toBe(180);

    // Reward cards update in real time; distance card stays unaffected
    expect(evaluateRule(instant500, afterSummary).integerUnits).toBe(1);
    expect(evaluateRule(instant500, afterSummary).remainderToNext).toBe(350);
    expect(evaluateRule(accumulate1000, afterSummary).integerUnits).toBe(0);
    expect(evaluateRule(accumulate1000, afterSummary).remainderToNext).toBe(350);
    expect(evaluateRule(distance5km, afterSummary).integerUnits).toBe(2);
  });

  it("keeps sustenance cost separated from reward remaining balance", () => {
    const afterSustenance = applyExpenseToWalk(baseWalk, "sustenance", 240);
    const summary = summarizeWalks([afterSustenance]);
    expect(summary.sustenanceCostYen).toBe(420);
    expect(summary.rewardSpentYen).toBe(0);
    expect(summary.rewardRemainingYen).toBe(1000);
  });

  it("calculates Haversine track distance while ignoring segment jumps", () => {
    const dist = calculateTrackDistanceKm([
      { lat: 35.681236, lng: 139.767125, timestamp: "2026-11-30T01:00:00Z", segmentIndex: 0 },
      { lat: 35.691236, lng: 139.767125, timestamp: "2026-11-30T01:15:00Z", segmentIndex: 0 },
      // Jump in segmentIndex 1 (should not add segment 0 -> 1 gap)
      { lat: 35.75, lng: 139.767125, timestamp: "2026-11-30T01:30:00Z", segmentIndex: 1 },
    ]);
    // ~1.11 km for 0.01 deg latitude
    expect(dist).toBeGreaterThan(1.05);
    expect(dist).toBeLessThan(1.18);
  });
});
