import { evaluateRule, roundToDecimals, summarizeWalks } from "./calculator";
import { StorageLike, normalizeTrackPoint } from "./storage";
import {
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
}

export type ParseQuestInputResult =
  | { ok: true; candidate: QuestImportCandidate }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

/**
 * Converts a raw `sanpo-quests` GeneratedSession JSON object (or an already-normalized QuestHandoff)
 * into a QuestImportCandidate.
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

    const handoff: QuestHandoff = {
      sourceApp: "sanpo-quests",
      sessionId: raw.sessionId.trim(),
      importedAt: now.toISOString(),
      importMethod,
      completedAt:
        typeof raw.completedAt === "string" ? raw.completedAt : null,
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
      baseScore:
        typeof raw.baseScore === "number" && Number.isFinite(raw.baseScore)
          ? Math.round(raw.baseScore)
          : undefined,
      totalScore: Math.round(Number(raw.totalScore) || 0),
      refillPenaltyTotal:
        typeof raw.refillPenaltyTotal === "number" &&
        Number.isFinite(raw.refillPenaltyTotal)
          ? Math.round(raw.refillPenaltyTotal)
          : undefined,
      distanceMeters:
        typeof raw.distanceMeters === "number" &&
        Number.isFinite(raw.distanceMeters)
          ? Math.round(raw.distanceMeters)
          : undefined,
      ruleSummaries,
      memo: typeof raw.memo === "string" ? raw.memo : "",
    };

    return {
      ok: true,
      candidate: {
        handoff,
        trackPoints: extractTrackPoints(raw.trackPoints ?? raw.track),
        statusLabel: "取り込みデータ",
        sourceSlot,
      },
    };
  }

  // Case B: `sanpo-quests` GeneratedSession structure
  const sessionId =
    typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "";
  const rulesRaw = Array.isArray(raw.rules) ? raw.rules : null;
  if (!sessionId || !rulesRaw) {
    return {
      ok: false,
      error:
        "sanpo-quests のセッション JSON 形式（id / rules）を認識できませんでした。",
    };
  }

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
      bonusCount: state ? Math.max(0, Math.floor(Number(state.bonusCount) || 0)) : 0,
      penaltyCount: state
        ? Math.max(0, Math.floor(Number(state.penaltyCount) || 0))
        : 0,
      detail:
        state && typeof state.lastCheckDetail === "string" && state.lastCheckDetail.trim()
          ? state.lastCheckDetail.trim()
          : undefined,
    });
  }

  const config = isRecord(raw.config) ? raw.config : {};
  const diffKey = typeof config.difficulty === "string" ? config.difficulty : "";
  const revealKey = typeof config.revealMode === "string" ? config.revealMode : "";
  const modeKey = typeof config.walkMode === "string" ? config.walkMode : "";

  const totalDistanceMeters =
    typeof raw.totalDistanceMeters === "number" &&
    Number.isFinite(raw.totalDistanceMeters) &&
    raw.totalDistanceMeters >= 0
      ? Math.round(raw.totalDistanceMeters)
      : undefined;

  const statusRaw = typeof raw.status === "string" ? raw.status : "";
  const statusLabel =
    statusRaw === "completed"
      ? "完了済み"
      : statusRaw === "active"
        ? "進行中"
        : "下書き";

  const handoff: QuestHandoff = {
    sourceApp: "sanpo-quests",
    sessionId,
    importedAt: now.toISOString(),
    importMethod,
    completedAt:
      typeof raw.completedAt === "string"
        ? raw.completedAt
        : typeof raw.startedAt === "string"
          ? raw.startedAt
          : typeof raw.createdAt === "string"
            ? raw.createdAt
            : null,
    difficultyLabel: DIFFICULTY_LABELS[diffKey] ?? (diffKey || undefined),
    revealModeLabel: REVEAL_MODE_LABELS[revealKey] ?? (revealKey || undefined),
    walkModeLabel: WALK_MODE_LABELS[modeKey] ?? (modeKey || undefined),
    baseScore:
      typeof raw.baseScore === "number" && Number.isFinite(raw.baseScore)
        ? Math.round(raw.baseScore)
        : undefined,
    totalScore: Math.round(Number(raw.totalScore) || 0),
    refillPenaltyTotal:
      typeof raw.refillPenaltyTotal === "number" &&
      Number.isFinite(raw.refillPenaltyTotal)
        ? Math.round(raw.refillPenaltyTotal)
        : undefined,
    distanceMeters: totalDistanceMeters,
    ruleSummaries,
    memo: typeof raw.memo === "string" ? raw.memo : "",
  };

  return {
    ok: true,
    candidate: {
      handoff,
      trackPoints: extractTrackPoints(raw.track),
      statusLabel,
      sourceSlot,
    },
  };
}

/**
 * Parses either a JSON string or a copied `【Sanpo Quests 散歩メモ】` plain text block.
 */
export function parseSanpoQuestsTextOrJson(
  rawText: string,
  now: Date = new Date()
): ParseQuestInputResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: "JSON または散歩メモテキストを入力してください。" };
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const target = Array.isArray(parsed) ? parsed[0] : parsed;
      return parseSanpoQuestsSessionObject(target, "json", "manual", now);
    } catch {
      return {
        ok: false,
        error: "JSON の構文エラーです。コピーした JSON 全体を確認してください。",
      };
    }
  }

  // Fallback: parse `【Sanpo Quests 散歩メモ】` text format
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim());
  const scoreMatch = trimmed.match(/最終スコア[:：]\s*(-?\d+)\s*pt(?:（基礎点\s*(-?\d+)\s*pt）)?/);
  const condMatch = trimmed.match(/条件[:：]\s*([^\n]+)/);
  const dateMatch = trimmed.match(/日時[:：]\s*([^\n]+)/);
  const distKmMatch = trimmed.match(/徒歩距離[:：]\s*([\d.]+)\s*km/i);
  const distMMatch = trimmed.match(/徒歩距離[:：]\s*(\d+)\s*m/i);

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

  if (!scoreMatch && ruleSummaries.length === 0 && !trimmed.includes("Sanpo Quests")) {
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
    sessionId: `text-${now.getTime()}`,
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
    candidate: {
      handoff,
      trackPoints: [],
      statusLabel: "テキスト貼付",
      sourceSlot: "manual",
    },
  };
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
  lines.push(`- 浮いた交通費（グロス）：${summary.grossSavedFareYen.toLocaleString()} 円`);
  lines.push(
    `- ご褒美残余枠：${summary.rewardRemainingYen.toLocaleString()} 円（使用済みご褒美：${summary.rewardSpentYen.toLocaleString()} 円）`
  );
  lines.push(
    `- 補給コスト（別枠・減額対象外）：${summary.sustenanceCostYen.toLocaleString()} 円`
  );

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
