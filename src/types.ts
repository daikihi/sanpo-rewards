export const CURRENT_SCHEMA_VERSION = 2;
export const DEFAULT_FARE_PER_KM_YEN = 65;

export type BasisType = "fare" | "distance";
export type RoundingMode = "floor" | "round" | "ceil" | "decimal";
export type PresetPatternId = "instant" | "accumulate" | "distance_linked";

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface TrackPoint extends GeoPoint {
  timestamp: string;
  segmentIndex?: number;
  accuracyMeters?: number;
  source?: "manual" | "auto" | "imported" | "sample";
}

export type QuickPickCategory = "reward" | "sustenance";
export type QuickPickStatus = "pending" | "confirmed";

export interface QuickPickItem {
  id: string;
  category: QuickPickCategory;
  status: QuickPickStatus;
  amountYen: number | null;
  memo: string;
  createdAt: string;
  confirmedAt?: string | null;
  appliedWalkId?: string | null;
  location?: GeoPoint | null;
}

export interface QuestRuleSummary {
  ruleId: string;
  title: string;
  scoreDelta: number;
  bonusCount: number;
  penaltyCount: number;
  detail?: string;
}

export interface QuestHandoff {
  sourceApp: "sanpo-quests";
  sessionId: string;
  importedAt: string;
  importMethod: "localStorage" | "json" | "text";
  startedAt?: string | null;
  completedAt?: string | null;
  durationMinutes?: number;
  difficultyLabel?: string;
  revealModeLabel?: string;
  walkModeLabel?: string;
  baseScore?: number;
  totalScore: number;
  refillPenaltyTotal?: number;
  distanceMeters?: number;
  warpSegmentCount?: number;
  warpDistanceMeters?: number;
  eventLogMemos?: string[];
  ruleSummaries: QuestRuleSummary[];
  memo: string;
  rawSummaryText?: string;
}

export interface AppSettings {
  farePerKmYen: number;
}

export interface WalkInput {
  id: string;
  date: string;
  title: string;
  plannedFareYen: number;    // 想定運賃（円）
  actualFareYen: number;     // 実際の運賃（円）
  sustenanceCostYen: number; // 水分・飴・グミ等の補給コスト（ご褒美枠と分離）
  rewardSpentYen: number;    // すでに使ったご褒美支出（円）
  distanceKm: number;        // 歩行距離（km）
  steps: number;             // 歩数（歩）
  durationMinutes: number;   // 歩行時間（分）
  detourCount: number;       // 寄り道・発見数（軽量カウント）
  // v0.2 extensions (optional/nullable for v0.1 backward compatibility)
  schemaVersion?: number;
  memo?: string;
  sourceApp?: "sanpo-quests" | null;
  sourceSessionId?: string | null;
  needsCostReview?: boolean;
  trackPoints?: TrackPoint[];
  quickPicks?: QuickPickItem[];
  questHandoff?: QuestHandoff | null;
}

export interface RewardRule {
  id: string;
  pattern: PresetPatternId;
  name: string;
  unitLabel: string; // 例: "円分", "口", "回分"
  basis: BasisType;
  unitAmount: number; // 円 または km（> 0）
  rounding: RoundingMode;
  decimals: number;
  description: string;
}

export interface EvaluatedRule {
  rule: RewardRule;
  sourceValue: number;
  rawUnits: number;
  displayValue: string;
  integerUnits: number;
  remainderToNext: number;
}

export interface WalkSummary {
  grossSavedFareYen: number;  // 浮いた交通費（グロス）
  sustenanceCostYen: number;  // 補給コスト（別枠・ご褒美枠を削らない）
  rewardSpentYen: number;     // ご褒美支出
  rewardRemainingYen: number; // ご褒美に回せる残余額
  distanceKm: number;
  totalSteps: number;
  durationMinutes: number;
  detourCount: number;
}
