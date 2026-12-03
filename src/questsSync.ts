import {
  calculateTrackDistanceKm,
  estimateFareFromKm,
  estimateStepsFromKm,
  evaluateRule,
  roundToDecimals,
  summarizeWalks,
} from "./calculator";
import { StorageLike, normalizeTrackPoint } from "./storage";
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_FARE_PER_KM_YEN,
  QuestHandoff,
  QuestRuleSummary,
  RewardRule,
  TrackPoint,
  WalkInput,
  WalkSummary,
} from "./types";

export const SANPO_QUESTS_STORAGE_KEYS = {
  ACTIVE_SESSION: "sanpo-quests:active-session",
  SESSION_HISTORY: "sanpo-quests:session-history",
} as const;

const DIFFICULTY_LABELS: Record<string, string> = {
  light: "ライト",
  standard: "スタンダード",
  hard: "ハード",
};

const REVEAL_MODE_LABELS: Record<string, string> = {
  open: "オープン",
  blind_hint: "条件秘匿（ヒントのみ）",
  blind_secret: "完全シークレット",
};

const WALK_MODE_LABELS: Record<string, string> = {
  solo: "ソロ",
  pair: "ペア",
};

export interface QuestImportCandidate {
  handoff: QuestHandoff;
  trackPoints: TrackPoint[];
  statusLabel: string;
  sourceSlot: "active" | "history" | "manual";
  titleHint?: string;
}

export type ParseQuestInputResult =
  | { ok: true; candidate: QuestImportCandidate }
  | { ok: false; error: string };

export type ParseQuestImportBatchResult =
  | { ok: true; candidates: QuestImportCandidate[]; skippedCount: number }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toOptionalNonNegNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function toOptionalFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function toOptionalIsoString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return null;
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

function extractTrackPoints(rawTrack: unknown): TrackPoint[] {
  if (!Array.isArray(rawTrack)) return [];
  const points: TrackPoint[] = [];
  for (const pt of rawTrack) {
    const normalized = normalizeTrackPoint(pt);
    if (normalized) {
      points.push({ ...normalized, source: "imported" });
    }
  }
  return points;
}

function extractEventLogMemos(rawEventLogs: unknown): string[] {
  if (!Array.isArray(rawEventLogs)) return [];
  const seen = new Set<string>();
  const memos: string[] = [];

  const pushUnique = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    memos.push(trimmed);
  };

  for (const entry of rawEventLogs) {
    if (typeof entry === "string") {
      pushUnique(entry);
      continue;
    }
    if (!isRecord(entry)) continue;

    // Prefer explicit memo/note fields on event logs
    const candidateText =
      (typeof entry.memo === "string" && entry.memo.trim()) ||
      (typeof entry.note === "string" && entry.note.trim()) ||
      (typeof entry.text === "string" && entry.text.trim()) ||
      (typeof entry.comment === "string" && entry.comment.trim()) ||
      (typeof entry.message === "string" && entry.message.trim()) ||
      (typeof entry.detail === "string" && entry.detail.trim()) ||
      (typeof entry.description === "string" && entry.description.trim()) ||
      "";

    if (candidateText) {
      pushUnique(candidateText);
    }
  }

  return memos;
}

function extractWarpSummary(rawWarpSegments: unknown): {
  warpSegmentCount?: number;
  warpDistanceMeters?: number;
} {
  if (!Array.isArray(rawWarpSegments) || rawWarpSegments.length === 0) {
    return {};
  }

  let count = 0;
  let totalWarpMeters = 0;
  let hasDistance = false;

  for (const seg of rawWarpSegments) {
    if (seg === null || seg === undefined) continue;
    count += 1;
    if (isRecord(seg)) {
      const distM =
        toOptionalNonNegNumber(seg.distanceMeters) ??
        toOptionalNonNegNumber(seg.totalDistanceMeters);
      if (distM !== undefined) {
        totalWarpMeters += distM;
        hasDistance = true;
      } else {
        const distKm = toOptionalNonNegNumber(seg.distanceKm);
        if (distKm !== undefined) {
          totalWarpMeters += distKm * 1000;
          hasDistance = true;
        }
      }
    }
  }

  if (count === 0) return {};
  return {
    warpSegmentCount: count,
    warpDistanceMeters: hasDistance ? Math.round(totalWarpMeters) : undefined,
  };
}

function extractDistanceMeters(
  raw: Record<string, unknown>,
  trackPoints: TrackPoint[]
): number | undefined {
  const directMeters =
    toOptionalNonNegNumber(raw.totalDistanceMeters) ??
    toOptionalNonNegNumber(raw.walkingDistanceMeters) ??
    toOptionalNonNegNumber(raw.distanceMeters);

  if (directMeters !== undefined) {
    if (directMeters > 0 || trackPoints.length < 2) {
      return Math.round(directMeters);
    }
  }

  const directKm =
    toOptionalNonNegNumber(raw.totalDistanceKm) ??
    toOptionalNonNegNumber(raw.distanceKm);
  if (directKm !== undefined && directKm > 0) {
    return Math.round(directKm * 1000);
  }

  if (trackPoints.length >= 2) {
    const computedKm = calculateTrackDistanceKm(trackPoints);
    if (computedKm > 0) {
      return Math.round(computedKm * 1000);
    }
  }

  return directMeters !== undefined ? Math.round(directMeters) : undefined;
}

function extractDurationMinutes(
  raw: Record<string, unknown>,
  startedAt: string | null,
  completedAt: string | null,
  trackPoints: TrackPoint[]
): number | undefined {
  const directMinutes = toOptionalNonNegNumber(raw.durationMinutes);
  if (directMinutes !== undefined) {
    return Math.round(directMinutes);
  }

  const directSeconds =
    toOptionalNonNegNumber(raw.durationSeconds) ??
    toOptionalNonNegNumber(raw.elapsedSeconds);
  if (directSeconds !== undefined) {
    return Math.round(directSeconds / 60);
  }

  const directMs =
    toOptionalNonNegNumber(raw.durationMs) ??
    toOptionalNonNegNumber(raw.elapsedMs);
  if (directMs !== undefined) {
    return Math.round(directMs / 60000);
  }

  if (startedAt && completedAt) {
    const startMs = Date.parse(startedAt);
    const endMs = Date.parse(completedAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const minutes = Math.round((endMs - startMs) / 60000);
      // Guard against obviously invalid multi-day gaps
      if (minutes <= 48 * 60) {
        return minutes;
      }
    }
  }

  if (trackPoints.length >= 2) {
    const firstMs = Date.parse(trackPoints[0].timestamp);
    const lastMs = Date.parse(trackPoints[trackPoints.length - 1].timestamp);
    if (Number.isFinite(firstMs) && Number.isFinite(lastMs) && lastMs >= firstMs) {
      const minutes = Math.round((lastMs - firstMs) / 60000);
      if (minutes <= 48 * 60) {
        return minutes;
      }
    }
  }

  return undefined;
}

export function extractWalkDateYmd(
  dateCandidate: string | null | undefined,
  fallbackNow: Date = new Date()
): string {
  if (typeof dateCandidate === "string" && dateCandidate.trim()) {
    const trimmed = dateCandidate.trim();
    const ymdMatch = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (ymdMatch) {
      const yyyy = ymdMatch[1];
      const mm = ymdMatch[2].padStart(2, "0");
      const dd = ymdMatch[3].padStart(2, "0");
      return `${yyyy}-${mm}-${dd}`;
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      return new Date(parsedMs).toISOString().slice(0, 10);
    }
  }
  return fallbackNow.toISOString().slice(0, 10);
}

function isLikelySanpoQuestsSession(
  raw: Record<string, unknown>,
  sessionId: string
): boolean {
  if (raw.sourceApp === "sanpo-quests") return true;
  if (sessionId.startsWith("sq-")) return true;
  if (Array.isArray(raw.rules)) return true;
  if (Array.isArray(raw.ruleSummaries)) return true;
  if (Array.isArray(raw.eventLogs)) return true;
  if (Array.isArray(raw.warpSegments)) return true;
  if (Array.isArray(raw.track)) return true;
  if (toOptionalNonNegNumber(raw.totalDistanceMeters) !== undefined) return true;
  if (toOptionalNonNegNumber(raw.distanceMeters) !== undefined) return true;
  if (toOptionalNonNegNumber(raw.distanceKm) !== undefined) return true;
  if (toOptionalFiniteNumber(raw.totalScore) !== undefined) return true;
  if (isRecord(raw.config) || isRecord(raw.progress)) return true;
  return false;
}

/**
 * Converts a raw `sanpo-quests` GeneratedSession JSON object (or an already-normalized QuestHandoff)
 * into a QuestImportCandidate, tolerating empty tracks, missing fields, `eventLogs` memos,
 * `warpSegments`, and large distances.
 */
export function parseSanpoQuestsSessionObject(
  raw: unknown,
  importMethod: "localStorage" | "json",
  sourceSlot: "active" | "history" | "manual" = "manual",
  now: Date = new Date()
): ParseQuestInputResult {
  if (!isRecord(raw)) {
    return { ok: false, error: "JSON オブジェクトではありません。" };
  }

  // Case A: Already a QuestHandoff-shaped object
  if (
    raw.sourceApp === "sanpo-quests" &&
    typeof raw.sessionId === "string" &&
    raw.sessionId.trim()
  ) {
    const trackPoints = extractTrackPoints(raw.trackPoints ?? raw.track);
    const ruleSummaries: QuestRuleSummary[] = Array.isArray(raw.ruleSummaries)
      ? raw.ruleSummaries
          .filter(isRecord)
          .map((r, idx) => ({
            ruleId:
              typeof r.ruleId === "string" && r.ruleId ? r.ruleId : `r-${idx}`,
            title: typeof r.title === "string" ? r.title : "ルール",
            scoreDelta: Math.round(Number(r.scoreDelta) || 0),
            bonusCount: Math.max(0, Math.floor(Number(r.bonusCount) || 0)),
            penaltyCount: Math.max(0, Math.floor(Number(r.penaltyCount) || 0)),
            detail: typeof r.detail === "string" ? r.detail : undefined,
          }))
      : [];

    const startedAt = toOptionalIsoString(raw.startedAt);
    const completedAt = toOptionalIsoString(raw.completedAt);
    const distanceMeters = extractDistanceMeters(raw, trackPoints);
    const durationMinutes = extractDurationMinutes(
      raw,
      startedAt,
      completedAt,
      trackPoints
    );
    const directMemo = typeof raw.memo === "string" ? raw.memo.trim() : "";
    const eventLogMemos = extractEventLogMemos(raw.eventLogMemos ?? raw.eventLogs);
    const warp = extractWarpSummary(raw.warpSegments);

    const handoff: QuestHandoff = {
      sourceApp: "sanpo-quests",
      sessionId: raw.sessionId.trim(),
      importedAt: now.toISOString(),
      importMethod,
      startedAt,
      completedAt,
      durationMinutes,
      difficultyLabel:
        typeof raw.difficultyLabel === "string"
          ? raw.difficultyLabel
          : undefined,
      revealModeLabel:
        typeof raw.revealModeLabel === "string"
          ? raw.revealModeLabel
          : undefined,
      walkModeLabel:
        typeof raw.walkModeLabel === "string" ? raw.walkModeLabel : undefined,
      baseScore: toOptionalFiniteNumber(raw.baseScore) !== undefined
        ? Math.round(toOptionalFiniteNumber(raw.baseScore)!)
        : undefined,
      totalScore: Math.round(toOptionalFiniteNumber(raw.totalScore) ?? 0),
      refillPenaltyTotal:
        toOptionalFiniteNumber(raw.refillPenaltyTotal) !== undefined
          ? Math.round(toOptionalFiniteNumber(raw.refillPenaltyTotal)!)
          : undefined,
      distanceMeters,
      warpSegmentCount:
        toOptionalNonNegNumber(raw.warpSegmentCount) !== undefined
          ? Math.floor(toOptionalNonNegNumber(raw.warpSegmentCount)!)
          : warp.warpSegmentCount,
      warpDistanceMeters:
        toOptionalNonNegNumber(raw.warpDistanceMeters) !== undefined
          ? Math.round(toOptionalNonNegNumber(raw.warpDistanceMeters)!)
          : warp.warpDistanceMeters,
      eventLogMemos: eventLogMemos.length > 0 ? eventLogMemos : undefined,
      ruleSummaries,
      memo: directMemo || eventLogMemos.join(" / "),
    };

    return {
      ok: true,
      candidate: {
        handoff,
        trackPoints,
        statusLabel: "取り込みデータ",
        sourceSlot,
        titleHint:
          typeof raw.title === "string" && raw.title.trim()
            ? raw.title.trim()
            : undefined,
      },
    };
  }

  // Case B: `sanpo-quests` GeneratedSession structure (tolerant of missing optional fields)
  const sessionId =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id.trim()
      : typeof raw.sessionId === "string" && raw.sessionId.trim()
        ? raw.sessionId.trim()
        : "";

  if (!sessionId || !isLikelySanpoQuestsSession(raw, sessionId)) {
    return {
      ok: false,
      error:
        "sanpo-quests のセッション JSON 形式（id / 距離・スコア・ルール等）を認識できませんでした。",
    };
  }

  const rulesRaw = Array.isArray(raw.rules) ? raw.rules : [];
  const progressMap = isRecord(raw.progress) ? raw.progress : {};
  const ruleSummaries: QuestRuleSummary[] = [];

  for (const [idx, item] of rulesRaw.entries()) {
    if (!isRecord(item)) continue;
    const ruleId =
      typeof item.ruleId === "string" && item.ruleId
        ? item.ruleId
        : typeof item.id === "string" && item.id
          ? item.id
          : `rule-${idx}`;
    const title =
      typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : `ルール ${idx + 1}`;
    const state = isRecord(progressMap[ruleId]) ? progressMap[ruleId] : null;
    ruleSummaries.push({
      ruleId,
      title,
      scoreDelta: state ? Math.round(Number(state.scoreDelta) || 0) : 0,
      bonusCount: state
        ? Math.max(0, Math.floor(Number(state.bonusCount) || 0))
        : 0,
      penaltyCount: state
        ? Math.max(0, Math.floor(Number(state.penaltyCount) || 0))
        : 0,
      detail:
        state &&
        typeof state.lastCheckDetail === "string" &&
        state.lastCheckDetail.trim()
          ? state.lastCheckDetail.trim()
          : undefined,
    });
  }

  const config = isRecord(raw.config) ? raw.config : {};
  const diffKey = typeof config.difficulty === "string" ? config.difficulty : "";
  const revealKey =
    typeof config.revealMode === "string" ? config.revealMode : "";
  const modeKey = typeof config.walkMode === "string" ? config.walkMode : "";

  const trackPoints = extractTrackPoints(raw.track ?? raw.trackPoints);
  const distanceMeters = extractDistanceMeters(raw, trackPoints);

  const startedAt =
    toOptionalIsoString(raw.startedAt) ?? toOptionalIsoString(raw.createdAt);
  const completedAt =
    toOptionalIsoString(raw.completedAt) ??
    toOptionalIsoString(raw.endedAt) ??
    toOptionalIsoString(raw.updatedAt) ??
    startedAt;
  const durationMinutes = extractDurationMinutes(
    raw,
    startedAt,
    completedAt,
    trackPoints
  );

  const directMemo = typeof raw.memo === "string" ? raw.memo.trim() : "";
  const eventLogMemos = extractEventLogMemos(raw.eventLogs);
  const resolvedMemo = directMemo || eventLogMemos.join(" / ");
  const warp = extractWarpSummary(raw.warpSegments);

  const statusRaw = typeof raw.status === "string" ? raw.status : "";
  const statusLabel =
    statusRaw === "completed"
      ? "完了済み"
      : statusRaw === "active"
        ? "進行中"
        : "セッション";

  const baseScoreNum = toOptionalFiniteNumber(raw.baseScore);
  const refillPenaltyNum = toOptionalFiniteNumber(raw.refillPenaltyTotal);

  const handoff: QuestHandoff = {
    sourceApp: "sanpo-quests",
    sessionId,
    importedAt: now.toISOString(),
    importMethod,
    startedAt,
    completedAt,
    durationMinutes,
    difficultyLabel: DIFFICULTY_LABELS[diffKey] ?? (diffKey || undefined),
    revealModeLabel: REVEAL_MODE_LABELS[revealKey] ?? (revealKey || undefined),
    walkModeLabel: WALK_MODE_LABELS[modeKey] ?? (modeKey || undefined),
    baseScore: baseScoreNum !== undefined ? Math.round(baseScoreNum) : undefined,
    totalScore: Math.round(toOptionalFiniteNumber(raw.totalScore) ?? 0),
    refillPenaltyTotal:
      refillPenaltyNum !== undefined ? Math.round(refillPenaltyNum) : undefined,
    distanceMeters,
    warpSegmentCount: warp.warpSegmentCount,
    warpDistanceMeters: warp.warpDistanceMeters,
    eventLogMemos: eventLogMemos.length > 0 ? eventLogMemos : undefined,
    ruleSummaries,
    memo: resolvedMemo,
  };

  return {
    ok: true,
    candidate: {
      handoff,
      trackPoints,
      statusLabel,
      sourceSlot,
      titleHint:
        typeof raw.title === "string" && raw.title.trim()
          ? raw.title.trim()
          : undefined,
    },
  };
}

/**
 * Parses a JSON payload (single session, array of sessions, or container object)
 * or a copied `【Sanpo Quests 散歩メモ】` plain text block into one or more candidates.
 */
export function parseSanpoQuestsImportInput(
  rawText: string,
  now: Date = new Date()
): ParseQuestImportBatchResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: "JSON または散歩メモテキストを入力してください。" };
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        error: "JSON の構文エラーです。コピーした JSON 全体を確認してください。",
      };
    }

    const rawItems: unknown[] = [];
    if (Array.isArray(parsed)) {
      rawItems.push(...parsed);
    } else if (isRecord(parsed)) {
      // Support wrapper payloads such as `{ activeSession, sessionHistory }`, `{ sessions: [...] }`, `{ history: [...] }`
      let foundContainer = false;
      if (isRecord(parsed.activeSession)) {
        rawItems.push(parsed.activeSession);
        foundContainer = true;
      }
      for (const listKey of ["sessionHistory", "sessions", "history", "items"] as const) {
        if (Array.isArray(parsed[listKey])) {
          rawItems.push(...(parsed[listKey] as unknown[]));
          foundContainer = true;
        }
      }
      if (!foundContainer) {
        rawItems.push(parsed);
      }
    } else {
      return { ok: false, error: "JSON オブジェクトまたは配列ではありません。" };
    }

    if (rawItems.length === 0) {
      return {
        ok: false,
        error: "読み取り可能な sanpo-quests セッションが含まれていませんでした。",
      };
    }

    const candidates: QuestImportCandidate[] = [];
    const seenIds = new Set<string>();
    let skippedCount = 0;
    let firstError = "";

    for (const item of rawItems) {
      const res = parseSanpoQuestsSessionObject(item, "json", "manual", now);
      if (!res.ok) {
        skippedCount += 1;
        if (!firstError) firstError = res.error;
        continue;
      }
      if (seenIds.has(res.candidate.handoff.sessionId)) {
        skippedCount += 1;
        continue;
      }
      seenIds.add(res.candidate.handoff.sessionId);
      candidates.push(res.candidate);
    }

    if (candidates.length === 0) {
      return {
        ok: false,
        error:
          firstError ||
          "sanpo-quests のセッション JSON 形式を認識できませんでした。",
      };
    }

    return { ok: true, candidates, skippedCount };
  }

  // Fallback: parse `【Sanpo Quests 散歩メモ】` text format
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim());
  const scoreMatch = trimmed.match(
    /最終スコア[:：]\s*(-?\d+)\s*pt(?:（基礎点\s*(-?\d+)\s*pt）)?/
  );
  const condMatch = trimmed.match(/条件[:：]\s*([^\n]+)/);
  const dateMatch = trimmed.match(/日時[:：]\s*([^\n]+)/);
  const distKmMatch = trimmed.match(/徒歩距離[:：]\s*([\d.]+)\s*km/i);
  const distMMatch = trimmed.match(/徒歩距離[:：]\s*(\d+)\s*m/i);
  const idMatch = trimmed.match(/(?:セッションID|ID)[:：]\s*([A-Za-z0-9_-]+)/i);

  const ruleSummaries: QuestRuleSummary[] = [];
  for (const [idx, line] of lines.entries()) {
    const ruleMatch = line.match(/^\d+\.\s+(.+?)\s*[:：]\s*(.+)$/);
    if (!ruleMatch) continue;
    const title = ruleMatch[1].trim();
    const rest = ruleMatch[2].trim();
    const deltaMatch = rest.match(/([+-]\d+)\s*pt/);
    const bonusMatch = rest.match(/達成[×x](\d+)/);
    const penaltyMatch = rest.match(/違反[×x](\d+)/);
    ruleSummaries.push({
      ruleId: `text-rule-${idx}`,
      title,
      scoreDelta: deltaMatch ? Number(deltaMatch[1]) : 0,
      bonusCount: bonusMatch ? Number(bonusMatch[1]) : 0,
      penaltyCount: penaltyMatch ? Number(penaltyMatch[1]) : 0,
    });
  }

  let memo = "";
  const memoHeaderIdx = lines.findIndex((l) => l === "■ 散歩メモ");
  if (memoHeaderIdx >= 0) {
    memo = lines
      .slice(memoHeaderIdx + 1)
      .filter((l) => !l.startsWith("■ "))
      .join("\n")
      .trim();
  }

  if (
    !scoreMatch &&
    ruleSummaries.length === 0 &&
    !trimmed.includes("Sanpo Quests")
  ) {
    return {
      ok: false,
      error:
        "sanpo-quests の JSON または「【Sanpo Quests 散歩メモ】」形式のテキストとして読み取れませんでした。",
    };
  }

  let difficultyLabel: string | undefined;
  let revealModeLabel: string | undefined;
  let walkModeLabel: string | undefined;
  if (condMatch) {
    const parts = condMatch[1].split("/").map((p) => p.trim());
    difficultyLabel = parts[0] || undefined;
    revealModeLabel = parts[1] || undefined;
    walkModeLabel = parts[2] || undefined;
  }

  let distanceMeters: number | undefined;
  if (distKmMatch) {
    distanceMeters = Math.round(Number(distKmMatch[1]) * 1000);
  } else if (distMMatch) {
    distanceMeters = Math.round(Number(distMMatch[1]));
  }

  const handoff: QuestHandoff = {
    sourceApp: "sanpo-quests",
    sessionId: idMatch ? idMatch[1].trim() : `text-${now.getTime()}`,
    importedAt: now.toISOString(),
    importMethod: "text",
    completedAt: dateMatch ? dateMatch[1].trim() : null,
    difficultyLabel,
    revealModeLabel,
    walkModeLabel,
    baseScore: scoreMatch?.[2] ? Number(scoreMatch[2]) : undefined,
    totalScore: scoreMatch ? Number(scoreMatch[1]) : 0,
    distanceMeters,
    ruleSummaries,
    memo,
    rawSummaryText: trimmed,
  };

  return {
    ok: true,
    candidates: [
      {
        handoff,
        trackPoints: [],
        statusLabel: "テキスト貼付",
        sourceSlot: "manual",
      },
    ],
    skippedCount: 0,
  };
}

/**
 * Parses either a JSON string or a copied `【Sanpo Quests 散歩メモ】` plain text block,
 * returning the first valid QuestImportCandidate.
 */
export function parseSanpoQuestsTextOrJson(
  rawText: string,
  now: Date = new Date()
): ParseQuestInputResult {
  const res = parseSanpoQuestsImportInput(rawText, now);
  if (!res.ok) return res;
  return { ok: true, candidate: res.candidates[0] };
}

/**
 * Reads `sanpo-quests` active session and completed history from same-origin localStorage
 * without modifying or overwriting any `sanpo-rewards` state automatically.
 */
export function scanSameOriginQuestsStorage(
  storage?: StorageLike
): QuestImportCandidate[] {
  const store = resolveStorage(storage);
  if (!store) return [];

  const candidates: QuestImportCandidate[] = [];
  const seenIds = new Set<string>();

  const tryAdd = (raw: unknown, slot: "active" | "history") => {
    const parsed = parseSanpoQuestsSessionObject(raw, "localStorage", slot);
    if (!parsed.ok) return;
    if (seenIds.has(parsed.candidate.handoff.sessionId)) return;
    seenIds.add(parsed.candidate.handoff.sessionId);
    candidates.push(parsed.candidate);
  };

  try {
    const activeRaw = store.getItem(SANPO_QUESTS_STORAGE_KEYS.ACTIVE_SESSION);
    if (activeRaw) {
      tryAdd(JSON.parse(activeRaw), "active");
    }
  } catch {
    // Ignore malformed external key
  }

  try {
    const historyRaw = store.getItem(SANPO_QUESTS_STORAGE_KEYS.SESSION_HISTORY);
    if (historyRaw) {
      const parsed = JSON.parse(historyRaw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          tryAdd(item, "history");
        }
      }
    }
  } catch {
    // Ignore malformed external key
  }

  return candidates;
}

export function formatQuestDistanceKm(distanceMeters?: number): number | null {
  if (
    typeof distanceMeters !== "number" ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0
  ) {
    return null;
  }
  return roundToDecimals(distanceMeters / 1000, 2);
}

export function buildDefaultQuestWalkTitle(
  candidate: QuestImportCandidate
): string {
  if (candidate.titleHint && candidate.titleHint.trim()) {
    return candidate.titleHint.trim().slice(0, 48);
  }
  const firstMemoLine = candidate.handoff.memo
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (firstMemoLine) {
    const shortMemo =
      firstMemoLine.length > 26
        ? `${firstMemoLine.slice(0, 26)}…`
        : firstMemoLine;
    return `Questsさんぽ：${shortMemo}`;
  }
  if (candidate.handoff.difficultyLabel) {
    return `Questsさんぽ（${candidate.handoff.difficultyLabel}）`;
  }
  return "Questsさんぽ";
}

export interface AdaptQuestToWalkOptions {
  farePerKmYen?: number;
  now?: Date;
  walkId?: string;
}

/**
 * Adapts a `sanpo-quests` import candidate directly into a `WalkInput` record
 * with an initial draft fare derived from distance × `farePerKmYen` and
 * `needsCostReview: true` so the user can immediately view reward conversion
 * and edit actual fare / sustenance / reward expenses later.
 */
export function adaptQuestCandidateToWalk(
  candidate: QuestImportCandidate,
  options: AdaptQuestToWalkOptions = {}
): WalkInput {
  const now = options.now ?? new Date();
  const farePerKmYen =
    typeof options.farePerKmYen === "number" &&
    Number.isFinite(options.farePerKmYen) &&
    options.farePerKmYen > 0
      ? options.farePerKmYen
      : DEFAULT_FARE_PER_KM_YEN;

  const distanceFromMeters = formatQuestDistanceKm(
    candidate.handoff.distanceMeters
  );
  const distanceKm =
    distanceFromMeters !== null
      ? distanceFromMeters
      : calculateTrackDistanceKm(candidate.trackPoints);

  const plannedFareYen = estimateFareFromKm(distanceKm, farePerKmYen);
  const steps = estimateStepsFromKm(distanceKm);
  const date = extractWalkDateYmd(
    candidate.handoff.completedAt ??
      candidate.handoff.startedAt ??
      candidate.trackPoints[0]?.timestamp,
    now
  );

  const suffix = Math.random().toString(36).slice(2, 6);
  const id = options.walkId ?? `walk-sq-${now.getTime()}-${suffix}`;

  return {
    id,
    date,
    title: buildDefaultQuestWalkTitle(candidate),
    plannedFareYen,
    actualFareYen: 0,
    sustenanceCostYen: 0,
    rewardSpentYen: 0,
    distanceKm,
    steps,
    durationMinutes: candidate.handoff.durationMinutes ?? 0,
    detourCount: 0,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    memo: candidate.handoff.memo,
    sourceApp: "sanpo-quests",
    sourceSessionId: candidate.handoff.sessionId,
    needsCostReview: true,
    trackPoints: candidate.trackPoints,
    quickPicks: [],
    questHandoff: candidate.handoff,
  };
}

/**
 * Finds an existing walk in `sanpo-rewards` that already imported the given `sanpo-quests` session ID.
 */
export function findExistingWalkBySessionId(
  walks: readonly WalkInput[],
  sessionId: string
): WalkInput | null {
  const target = sessionId.trim();
  if (!target) return null;
  return (
    walks.find(
      (w) =>
        w.sourceSessionId === target || w.questHandoff?.sessionId === target
    ) ?? null
  );
}

function formatScoreDelta(delta: number): string {
  if (delta > 0) return `+${delta}pt`;
  if (delta < 0) return `${delta}pt`;
  return "±0pt";
}

export interface BuildCombinedSummaryOptions {
  mode: "single" | "cumulative";
  walks: WalkInput[];
  rules: RewardRule[];
  summary?: WalkSummary;
  questHandoff?: QuestHandoff | null;
}

/**
 * Builds a copy-ready walk diary / note summary combining `sanpo-rewards` cost/reward calculations
 * with linked `sanpo-quests` scores and rule results.
 */
export function buildCombinedSummaryText(
  options: BuildCombinedSummaryOptions
): string {
  const { mode, walks, rules } = options;
  const summary = options.summary ?? summarizeWalks(walks);
  const primaryWalk = walks[0] ?? null;
  const quest = options.questHandoff ?? primaryWalk?.questHandoff ?? null;

  const lines: string[] = [];
  if (mode === "single" && primaryWalk) {
    lines.push(`# さんぽ振り返り：${primaryWalk.title}（${primaryWalk.date}）`);
  } else {
    lines.push(`# さんぽ振り返り（累積 ${walks.length} 回分）`);
  }

  lines.push("");
  lines.push("## 歩いた手応え ＆ ご褒美収支（Sanpo Rewards）");
  lines.push(
    `- 歩いた距離・歩数：${summary.distanceKm} km / ${summary.totalSteps.toLocaleString()} 歩（${summary.durationMinutes} 分・寄り道 ${summary.detourCount} 件）`
  );
  lines.push(
    `- 浮いた交通費（グロス）：${summary.grossSavedFareYen.toLocaleString()} 円`
  );
  lines.push(
    `- ご褒美残余枠：${summary.rewardRemainingYen.toLocaleString()} 円（使用済みご褒美：${summary.rewardSpentYen.toLocaleString()} 円）`
  );
  lines.push(
    `- 補給コスト（別枠・減額対象外）：${summary.sustenanceCostYen.toLocaleString()} 円`
  );

  if (mode === "single" && primaryWalk?.memo?.trim()) {
    const walkMemo = primaryWalk.memo.trim();
    if (!quest || walkMemo !== quest.memo.trim()) {
      lines.push(`- メモ：${walkMemo}`);
    }
  }

  if (rules.length > 0) {
    lines.push("");
    lines.push("### ご褒美換算目安");
    for (const rule of rules) {
      const ev = evaluateRule(rule, summary);
      const nextUnit = rule.basis === "fare" ? "円" : "km";
      lines.push(
        `- ${rule.name}：${ev.displayValue} ${rule.unitLabel}（次まであと ${ev.remainderToNext} ${nextUnit}）`
      );
    }
  }

  if (quest) {
    lines.push("");
    lines.push("## クエスト結果（Sanpo Quests 連携）");
    const condParts = [
      quest.difficultyLabel,
      quest.revealModeLabel,
      quest.walkModeLabel,
    ].filter(Boolean);
    if (condParts.length > 0) {
      lines.push(`- 条件：${condParts.join(" / ")}`);
    }
    const baseNote =
      typeof quest.baseScore === "number"
        ? `（基礎点 ${quest.baseScore}pt）`
        : "";
    lines.push(`- 最終スコア：${quest.totalScore}pt${baseNote}`);
    if ((quest.refillPenaltyTotal ?? 0) < 0) {
      lines.push(`- おかわりコスト合計：${quest.refillPenaltyTotal}pt`);
    }
    const qKm = formatQuestDistanceKm(quest.distanceMeters);
    if (qKm !== null) {
      lines.push(`- クエスト計測距離：${qKm} km`);
    }
    if ((quest.warpSegmentCount ?? 0) > 0) {
      lines.push(`- 電車移動区間：${quest.warpSegmentCount} 件`);
    }

    if (quest.ruleSummaries.length > 0) {
      lines.push("");
      lines.push("### 縛りルール結果");
      for (const [idx, r] of quest.ruleSummaries.entries()) {
        const stats: string[] = [];
        if (r.bonusCount > 0) stats.push(`達成×${r.bonusCount}`);
        if (r.penaltyCount > 0) stats.push(`違反×${r.penaltyCount}`);
        const suffix = stats.length > 0 ? ` [${stats.join(" / ")}]` : "";
        lines.push(
          `${idx + 1}. ${r.title}：${formatScoreDelta(r.scoreDelta)}${suffix}`
        );
      }
    }

    if (quest.memo.trim()) {
      lines.push("");
      lines.push("### クエストメモ");
      lines.push(quest.memo.trim());
    }
  }

  lines.push("");
  lines.push("#おさんぽ #SanpoRewards" + (quest ? " #SanpoQuests" : ""));

  return lines.join("\n");
}
