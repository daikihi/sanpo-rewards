import {
  DEFAULT_FARE_PER_KM_YEN,
  EvaluatedRule,
  GeoPoint,
  QuickPickCategory,
  QuickPickItem,
  RewardRule,
  TrackPoint,
  WalkInput,
  WalkSummary,
} from "./types";

export const STEPS_PER_KM = 1400;
const EARTH_RADIUS_METERS = 6_371_000;

function nonNeg(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function roundToDecimals(value: number, decimals: number): number {
  const clamped = Math.max(0, Math.min(4, Math.floor(decimals)));
  const factor = Math.pow(10, clamped);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function estimateStepsFromKm(distanceKm: number): number {
  return Math.round(nonNeg(distanceKm) * STEPS_PER_KM);
}

/**
 * Estimates a draft planned fare (in yen) from walking distance (km) and unit fare (yen/km).
 */
export function estimateFareFromKm(
  distanceKm: number,
  farePerKmYen: number = DEFAULT_FARE_PER_KM_YEN
): number {
  const dist = nonNeg(distanceKm);
  const unit = nonNeg(farePerKmYen);
  if (dist === 0 || unit === 0) return 0;
  return Math.round(dist * unit);
}

/**
 * Computes Haversine distance between two geographic coordinates in meters.
 */
export function calculateHaversineDistanceMeters(
  a: GeoPoint,
  b: GeoPoint
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Sums consecutive track points sharing the same segmentIndex and returns distance in km (2 decimals).
 */
export function calculateTrackDistanceKm(
  trackPoints: readonly TrackPoint[]
): number {
  if (trackPoints.length < 2) return 0;
  let meters = 0;
  for (let i = 1; i < trackPoints.length; i++) {
    const prev = trackPoints[i - 1];
    const curr = trackPoints[i];
    if ((prev.segmentIndex ?? 0) !== (curr.segmentIndex ?? 0)) {
      continue;
    }
    meters += calculateHaversineDistanceMeters(prev, curr);
  }
  return roundToDecimals(meters / 1000, 2);
}

/**
 * Applies a confirmed expense to a WalkInput record without reducing the reward budget
 * when category is "sustenance".
 */
export function applyExpenseToWalk(
  walk: WalkInput,
  category: QuickPickCategory,
  amountYen: number,
  confirmedPick?: QuickPickItem
): WalkInput {
  const safeAmount = Math.round(nonNeg(amountYen));
  const nextQuickPicks = confirmedPick
    ? [
        ...(walk.quickPicks ?? []).filter((item) => item.id !== confirmedPick.id),
        confirmedPick,
      ]
    : walk.quickPicks;

  if (category === "sustenance") {
    return {
      ...walk,
      sustenanceCostYen: Math.round(nonNeg(walk.sustenanceCostYen)) + safeAmount,
      quickPicks: nextQuickPicks,
    };
  }

  return {
    ...walk,
    rewardSpentYen: Math.round(nonNeg(walk.rewardSpentYen)) + safeAmount,
    quickPicks: nextQuickPicks,
  };
}

export function summarizeWalks(records: WalkInput[]): WalkSummary {
  let grossSavedFareYen = 0;
  let sustenanceCostYen = 0;
  let rewardSpentYen = 0;
  let distanceKm = 0;
  let totalSteps = 0;
  let durationMinutes = 0;
  let detourCount = 0;

  for (const r of records) {
    const planned = nonNeg(r.plannedFareYen);
    const actual = nonNeg(r.actualFareYen);
    const saved = Math.max(0, planned - actual);
    const dist = nonNeg(r.distanceKm);
    const steps =
      typeof r.steps === "number" && Number.isFinite(r.steps) && r.steps >= 0
        ? Math.round(r.steps)
        : estimateStepsFromKm(dist);

    grossSavedFareYen += saved;
    sustenanceCostYen += nonNeg(r.sustenanceCostYen);
    rewardSpentYen += nonNeg(r.rewardSpentYen);
    distanceKm += dist;
    totalSteps += steps;
    durationMinutes += nonNeg(r.durationMinutes);
    detourCount += Math.max(0, Math.floor(nonNeg(r.detourCount)));
  }

  const rewardRemainingYen = grossSavedFareYen - rewardSpentYen;

  return {
    grossSavedFareYen,
    sustenanceCostYen,
    rewardSpentYen,
    rewardRemainingYen,
    distanceKm: roundToDecimals(distanceKm, 2),
    totalSteps,
    durationMinutes: Math.round(durationMinutes),
    detourCount,
  };
}

export function evaluateRule(rule: RewardRule, summary: WalkSummary): EvaluatedRule {
  const rawSource =
    rule.basis === "fare"
      ? Math.max(0, summary.rewardRemainingYen)
      : summary.distanceKm;
  const sourceValue = nonNeg(rawSource);

  if (!Number.isFinite(rule.unitAmount) || rule.unitAmount <= 0) {
    return {
      rule,
      sourceValue,
      rawUnits: 0,
      displayValue: "0",
      integerUnits: 0,
      remainderToNext: 0,
    };
  }

  const rawUnits = sourceValue / rule.unitAmount;
  const integerUnits = Math.floor(rawUnits + 1e-9);
  const nextTarget = (integerUnits + 1) * rule.unitAmount;
  const remainderToNext =
    rule.basis === "fare"
      ? Math.max(0, Math.ceil(nextTarget - sourceValue))
      : Math.max(0, roundToDecimals(nextTarget - sourceValue, 2));

  let displayValue: string;
  if (rule.rounding === "decimal") {
    const d = Math.max(0, Math.min(3, rule.decimals));
    displayValue = roundToDecimals(rawUnits, d).toFixed(d);
  } else if (rule.rounding === "round") {
    displayValue = String(Math.round(rawUnits));
  } else if (rule.rounding === "ceil") {
    displayValue = String(Math.ceil(rawUnits - 1e-9));
  } else {
    displayValue = String(integerUnits);
  }

  return {
    rule,
    sourceValue,
    rawUnits,
    displayValue,
    integerUnits,
    remainderToNext,
  };
}
