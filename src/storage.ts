import { estimateStepsFromKm } from "./calculator";
import { DEFAULT_RULES } from "./presets";
import {
  AppSettings,
  BasisType,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_FARE_PER_KM_YEN,
  GeoPoint,
  PresetPatternId,
  QuestHandoff,
  QuestRuleSummary,
  QuickPickCategory,
  QuickPickItem,
  QuickPickStatus,
  RewardRule,
  RoundingMode,
  TrackPoint,
  WalkInput,
} from "./types";

export const STORAGE_KEY_WALKS = "ww_reward_sim_walks_v1";
export const STORAGE_KEY_RULES = "ww_reward_sim_rules_v1";
export const STORAGE_KEY_QUICK_PICKS = "ww_reward_sim_quick_picks_v2";
export const STORAGE_KEY_SETTINGS = "ww_reward_sim_settings_v2";
export const STORAGE_KEY_ACTIVE_TRACK = "ww_reward_sim_active_track_v2";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const VALID_PATTERNS: readonly PresetPatternId[] = [
  "instant",
  "accumulate",
  "distance_linked",
];
const VALID_BASES: readonly BasisType[] = ["fare", "distance"];
const VALID_ROUNDINGS: readonly RoundingMode[] = [
  "floor",
  "round",
  "ceil",
  "decimal",
];
const VALID_QUICK_PICK_CATEGORIES: readonly QuickPickCategory[] = [
  "reward",
  "sustenance",
];
const VALID_QUICK_PICK_STATUSES: readonly QuickPickStatus[] = [
  "pending",
  "confirmed",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNonNegNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    if (
      typeof globalThis !== "undefined" &&
      "localStorage" in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

export function normalizeGeoPoint(raw: unknown): GeoPoint | null {
  if (!isRecord(raw)) return null;
  const latRaw = raw.lat ?? raw.latitude;
  const lngRaw = raw.lng ?? raw.lon ?? raw.longitude;
  if (latRaw === undefined || latRaw === null || lngRaw === undefined || lngRaw === null) {
    return null;
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function normalizeTimestamp(raw: unknown): string {
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim();
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return new Date().toISOString();
}

export function normalizeTrackPoint(raw: unknown): TrackPoint | null {
  if (!isRecord(raw)) return null;
  const geo = normalizeGeoPoint(raw);
  if (!geo) return null;

  const timestamp = normalizeTimestamp(raw.timestamp ?? raw.recordedAt ?? raw.time);

  const point: TrackPoint = {
    lat: geo.lat,
    lng: geo.lng,
    timestamp,
  };

  if (
    typeof raw.segmentIndex === "number" &&
    Number.isInteger(raw.segmentIndex) &&
    raw.segmentIndex >= 0
  ) {
    point.segmentIndex = raw.segmentIndex;
  }

  if (
    typeof raw.accuracyMeters === "number" &&
    Number.isFinite(raw.accuracyMeters) &&
    raw.accuracyMeters >= 0
  ) {
    point.accuracyMeters = Math.round(raw.accuracyMeters);
  }

  if (
    raw.source === "manual" ||
    raw.source === "auto" ||
    raw.source === "imported" ||
    raw.source === "sample"
  ) {
    point.source = raw.source;
  }

  return point;
}

export function normalizeQuickPick(
  raw: unknown,
  index: number
): QuickPickItem | null {
  if (!isRecord(raw)) return null;

  const category: QuickPickCategory = VALID_QUICK_PICK_CATEGORIES.includes(
    raw.category as QuickPickCategory
  )
    ? (raw.category as QuickPickCategory)
    : "reward";

  const rawStatus = raw.status as QuickPickStatus;
  const status: QuickPickStatus = VALID_QUICK_PICK_STATUSES.includes(rawStatus)
    ? rawStatus
    : "pending";

  let amountYen: number | null = null;
  if (raw.amountYen !== null && raw.amountYen !== undefined && raw.amountYen !== "") {
    const parsed = Number(raw.amountYen);
    if (Number.isFinite(parsed) && parsed >= 0) {
      amountYen = Math.round(parsed);
    }
  }

  const createdAt =
    typeof raw.createdAt === "string" && raw.createdAt.trim()
      ? raw.createdAt
      : new Date().toISOString();

  const confirmedAt =
    typeof raw.confirmedAt === "string" && raw.confirmedAt.trim()
      ? raw.confirmedAt
      : null;

  const appliedWalkId =
    typeof raw.appliedWalkId === "string" && raw.appliedWalkId.trim()
      ? raw.appliedWalkId
      : null;

  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id
        : `qp-loaded-${index}`,
    category,
    status,
    amountYen,
    memo: typeof raw.memo === "string" ? raw.memo : "",
    createdAt,
    confirmedAt,
    appliedWalkId,
    location: normalizeGeoPoint(raw.location),
  };
}

function normalizeQuestRuleSummary(
  raw: unknown,
  index: number
): QuestRuleSummary | null {
  if (!isRecord(raw)) return null;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;

  return {
    ruleId:
      typeof raw.ruleId === "string" && raw.ruleId.trim()
        ? raw.ruleId
        : `rule-${index}`,
    title,
    scoreDelta: Math.round(toFiniteNumber(raw.scoreDelta, 0)),
    bonusCount: Math.max(0, Math.floor(toNonNegNumber(raw.bonusCount, 0))),
    penaltyCount: Math.max(0, Math.floor(toNonNegNumber(raw.penaltyCount, 0))),
    detail:
      typeof raw.detail === "string" && raw.detail.trim()
        ? raw.detail.trim()
        : undefined,
  };
}

export function normalizeQuestHandoff(raw: unknown): QuestHandoff | null {
  if (!isRecord(raw)) return null;

  const sessionId =
    typeof raw.sessionId === "string" && raw.sessionId.trim()
      ? raw.sessionId.trim()
      : typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim()
        : "";
  if (!sessionId) return null;

  const importMethod =
    raw.importMethod === "localStorage" ||
    raw.importMethod === "json" ||
    raw.importMethod === "text"
      ? raw.importMethod
      : "json";

  const ruleSummaries: QuestRuleSummary[] = Array.isArray(raw.ruleSummaries)
    ? raw.ruleSummaries
        .map((item, idx) => normalizeQuestRuleSummary(item, idx))
        .filter((item): item is QuestRuleSummary => item !== null)
    : [];

  const eventLogMemos = Array.isArray(raw.eventLogMemos)
    ? raw.eventLogMemos
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : undefined;

  const warpSegmentCount =
    typeof raw.warpSegmentCount === "number" &&
    Number.isFinite(raw.warpSegmentCount) &&
    raw.warpSegmentCount >= 0
      ? Math.floor(raw.warpSegmentCount)
      : undefined;

  const warpDistanceMeters =
    typeof raw.warpDistanceMeters === "number" &&
    Number.isFinite(raw.warpDistanceMeters) &&
    raw.warpDistanceMeters >= 0
      ? Math.round(raw.warpDistanceMeters)
      : undefined;

  const durationMinutes =
    typeof raw.durationMinutes === "number" &&
    Number.isFinite(raw.durationMinutes) &&
    raw.durationMinutes >= 0
      ? Math.round(raw.durationMinutes)
      : undefined;

  return {
    sourceApp: "sanpo-quests",
    sessionId,
    importedAt:
      typeof raw.importedAt === "string" && raw.importedAt.trim()
        ? raw.importedAt
        : new Date().toISOString(),
    importMethod,
    startedAt:
      typeof raw.startedAt === "string" && raw.startedAt.trim()
        ? raw.startedAt
        : null,
    completedAt:
      typeof raw.completedAt === "string" && raw.completedAt.trim()
        ? raw.completedAt
        : null,
    durationMinutes,
    difficultyLabel:
      typeof raw.difficultyLabel === "string" && raw.difficultyLabel.trim()
        ? raw.difficultyLabel.trim()
        : undefined,
    revealModeLabel:
      typeof raw.revealModeLabel === "string" && raw.revealModeLabel.trim()
        ? raw.revealModeLabel.trim()
        : undefined,
    walkModeLabel:
      typeof raw.walkModeLabel === "string" && raw.walkModeLabel.trim()
        ? raw.walkModeLabel.trim()
        : undefined,
    baseScore:
      typeof raw.baseScore === "number" && Number.isFinite(raw.baseScore)
        ? Math.round(raw.baseScore)
        : undefined,
    totalScore: Math.round(toFiniteNumber(raw.totalScore, 0)),
    refillPenaltyTotal:
      typeof raw.refillPenaltyTotal === "number" &&
      Number.isFinite(raw.refillPenaltyTotal)
        ? Math.round(raw.refillPenaltyTotal)
        : undefined,
    distanceMeters:
      typeof raw.distanceMeters === "number" &&
      Number.isFinite(raw.distanceMeters) &&
      raw.distanceMeters >= 0
        ? Math.round(raw.distanceMeters)
        : undefined,
    warpSegmentCount,
    warpDistanceMeters,
    eventLogMemos:
      eventLogMemos && eventLogMemos.length > 0 ? eventLogMemos : undefined,
    ruleSummaries,
    memo: typeof raw.memo === "string" ? raw.memo : "",
    rawSummaryText:
      typeof raw.rawSummaryText === "string" && raw.rawSummaryText.trim()
        ? raw.rawSummaryText
        : undefined,
  };
}

/**
 * Normalizes a v0.1 or v0.2 WalkInput record.
 * Safely backfills missing v0.2 fields (`memo`, `sourceApp`, `sourceSessionId`, `needsCostReview`,
 * `trackPoints`, `quickPicks`, `questHandoff`) and returns null for corrupted non-object entries
 * so migration skips them cleanly.
 */
export function normalizeWalk(raw: unknown, index: number): WalkInput | null {
  if (!isRecord(raw)) return null;

  const distanceKm = toNonNegNumber(raw.distanceKm, 0);
  const steps =
    typeof raw.steps === "number" && Number.isFinite(raw.steps) && raw.steps >= 0
      ? Math.round(raw.steps)
      : estimateStepsFromKm(distanceKm);

  const trackPoints = Array.isArray(raw.trackPoints)
    ? raw.trackPoints
        .map((pt) => normalizeTrackPoint(pt))
        .filter((pt): pt is TrackPoint => pt !== null)
    : [];

  const quickPicks = Array.isArray(raw.quickPicks)
    ? raw.quickPicks
        .map((qp, idx) => normalizeQuickPick(qp, idx))
        .filter((qp): qp is QuickPickItem => qp !== null)
    : [];

  const questHandoff = normalizeQuestHandoff(raw.questHandoff);

  const sourceSessionId =
    typeof raw.sourceSessionId === "string" && raw.sourceSessionId.trim()
      ? raw.sourceSessionId.trim()
      : questHandoff?.sessionId ?? null;

  const sourceApp =
    raw.sourceApp === "sanpo-quests" || questHandoff?.sourceApp === "sanpo-quests"
      ? "sanpo-quests"
      : null;

  const needsCostReview =
    typeof raw.needsCostReview === "boolean" ? raw.needsCostReview : false;

  const memo = typeof raw.memo === "string" ? raw.memo : "";

  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id
        : `walk-loaded-${index}`,
    date:
      typeof raw.date === "string" && raw.date.trim()
        ? raw.date
        : new Date().toISOString().slice(0, 10),
    title:
      typeof raw.title === "string" && raw.title.trim()
        ? raw.title
        : "名称未設定ウォーク",
    plannedFareYen: Math.round(toNonNegNumber(raw.plannedFareYen, 0)),
    actualFareYen: Math.round(toNonNegNumber(raw.actualFareYen, 0)),
    sustenanceCostYen: Math.round(toNonNegNumber(raw.sustenanceCostYen, 0)),
    rewardSpentYen: Math.round(toNonNegNumber(raw.rewardSpentYen, 0)),
    distanceKm,
    steps,
    durationMinutes: Math.round(toNonNegNumber(raw.durationMinutes, 0)),
    detourCount: Math.max(0, Math.floor(toNonNegNumber(raw.detourCount, 0))),
    schemaVersion: CURRENT_SCHEMA_VERSION,
    memo,
    sourceApp,
    sourceSessionId,
    needsCostReview,
    trackPoints,
    quickPicks,
    questHandoff,
  };
}

export function normalizeRule(raw: unknown, index: number): RewardRule | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return null;

  const pattern: PresetPatternId = VALID_PATTERNS.includes(
    raw.pattern as PresetPatternId
  )
    ? (raw.pattern as PresetPatternId)
    : "instant";

  const basis: BasisType = VALID_BASES.includes(raw.basis as BasisType)
    ? (raw.basis as BasisType)
    : "fare";

  const rounding: RoundingMode = VALID_ROUNDINGS.includes(
    raw.rounding as RoundingMode
  )
    ? (raw.rounding as RoundingMode)
    : "floor";

  const unitAmount = toNonNegNumber(raw.unitAmount, 0);
  if (unitAmount <= 0) return null;

  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id
        : `rule-loaded-${index}`,
    pattern,
    name,
    unitLabel:
      typeof raw.unitLabel === "string" && raw.unitLabel.trim()
        ? raw.unitLabel
        : "単位",
    basis,
    unitAmount,
    rounding,
    decimals: Math.max(0, Math.min(3, Math.floor(toNonNegNumber(raw.decimals, 0)))),
    description: typeof raw.description === "string" ? raw.description : "",
  };
}

export function normalizeSettings(raw: unknown): AppSettings {
  if (!isRecord(raw)) {
    return { farePerKmYen: DEFAULT_FARE_PER_KM_YEN };
  }
  const farePerKmYen = Math.round(
    toNonNegNumber(raw.farePerKmYen, DEFAULT_FARE_PER_KM_YEN)
  );
  return {
    farePerKmYen: farePerKmYen > 0 ? Math.min(2000, farePerKmYen) : DEFAULT_FARE_PER_KM_YEN,
  };
}

export function createQuickPickDraft(
  category: QuickPickCategory,
  options?: {
    memo?: string;
    location?: GeoPoint | null;
    now?: Date;
    id?: string;
  }
): QuickPickItem {
  const now = options?.now ?? new Date();
  const suffix = Math.random().toString(36).slice(2, 7);
  return {
    id: options?.id ?? `qp-${now.getTime()}-${suffix}`,
    category,
    status: "pending",
    amountYen: null,
    memo: (options?.memo ?? "").trim(),
    createdAt: now.toISOString(),
    confirmedAt: null,
    appliedWalkId: null,
    location: options?.location ? normalizeGeoPoint(options.location) : null,
  };
}

export function loadWalks(storage?: StorageLike): WalkInput[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY_WALKS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => !(isRecord(item) && typeof item.id === "string" && item.id.startsWith("sample-")))
      .map((item, idx) => normalizeWalk(item, idx))
      .filter((item): item is WalkInput => item !== null);
  } catch {
    return [];
  }
}

export function saveWalks(walks: WalkInput[], storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY_WALKS, JSON.stringify(walks));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadRules(storage?: StorageLike): RewardRule[] {
  const store = resolveStorage(storage);
  if (!store) return DEFAULT_RULES;
  try {
    const raw = store.getItem(STORAGE_KEY_RULES);
    if (!raw) return DEFAULT_RULES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_RULES;
    const valid = parsed
      .map((item, idx) => normalizeRule(item, idx))
      .filter((item): item is RewardRule => item !== null);
    return valid.length > 0 ? valid : DEFAULT_RULES;
  } catch {
    return DEFAULT_RULES;
  }
}

export function saveRules(rules: RewardRule[], storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY_RULES, JSON.stringify(rules));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadQuickPicks(storage?: StorageLike): QuickPickItem[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY_QUICK_PICKS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) => normalizeQuickPick(item, idx))
      .filter((item): item is QuickPickItem => item !== null);
  } catch {
    return [];
  }
}

export function saveQuickPicks(
  items: QuickPickItem[],
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY_QUICK_PICKS, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSettings(storage?: StorageLike): AppSettings {
  const store = resolveStorage(storage);
  if (!store) return { farePerKmYen: DEFAULT_FARE_PER_KM_YEN };
  try {
    const raw = store.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) return { farePerKmYen: DEFAULT_FARE_PER_KM_YEN };
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return { farePerKmYen: DEFAULT_FARE_PER_KM_YEN };
  }
}

export function saveSettings(
  settings: AppSettings,
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(normalizeSettings(settings)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveTrack(storage?: StorageLike): TrackPoint[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  try {
    const raw = store.getItem(STORAGE_KEY_ACTIVE_TRACK);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((pt) => normalizeTrackPoint(pt))
      .filter((pt): pt is TrackPoint => pt !== null);
  } catch {
    return [];
  }
}

export function saveActiveTrack(
  points: TrackPoint[],
  storage?: StorageLike
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEY_ACTIVE_TRACK, JSON.stringify(points));
  } catch {
    // Ignore storage quota errors
  }
}
