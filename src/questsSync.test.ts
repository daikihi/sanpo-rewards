import { describe, expect, it } from "vitest";
import { summarizeWalks } from "./calculator";
import { DEFAULT_RULES } from "./presets";
import {
  SANPO_QUESTS_STORAGE_KEYS,
  adaptQuestCandidateToWalk,
  buildCombinedSummaryText,
  findExistingWalkBySessionId,
  parseSanpoQuestsImportInput,
  parseSanpoQuestsSessionObject,
  parseSanpoQuestsTextOrJson,
  scanSameOriginQuestsStorage,
} from "./questsSync";
import { StorageLike } from "./storage";
import { WalkInput } from "./types";

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

const sampleSessionJson = {
  id: "sq-session-01",
  schemaVersion: 2,
  createdAt: "2026-11-30T01:00:00Z",
  completedAt: "2026-11-30T03:00:00Z",
  status: "completed",
  config: {
    ruleCount: 3,
    difficulty: "standard",
    revealMode: "open",
    walkMode: "solo",
    excludedCategories: [],
  },
  baseScore: 100,
  totalScore: 135,
  refillPenaltyTotal: -10,
  totalDistanceMeters: 7420,
  rules: [
    { ruleId: "r-rail", title: "踏切を2回わたる" },
    { ruleId: "r-bakery", title: "個人ベーカリーを見つける" },
  ],
  progress: {
    "r-rail": { bonusCount: 1, penaltyCount: 0, scoreDelta: 25, lastCheckDetail: "2回達成" },
    "r-bakery": { bonusCount: 1, penaltyCount: 0, scoreDelta: 20 },
  },
  track: [
    { lat: 35.6812, lng: 139.7671, timestamp: "2026-11-30T01:00:00Z", segmentIndex: 0 },
    { lat: 35.6895, lng: 139.772, timestamp: "2026-11-30T02:00:00Z", segmentIndex: 0 },
  ],
  memo: "商店街の路地が面白かった",
};

describe("sanpo-quests sync & combined summary builder", () => {
  it("scans same-origin localStorage for active and history sessions without duplicates", () => {
    const storage = createMemoryStorage();
    storage.setItem(
      SANPO_QUESTS_STORAGE_KEYS.ACTIVE_SESSION,
      JSON.stringify({ ...sampleSessionJson, id: "sq-active", status: "active" })
    );
    storage.setItem(
      SANPO_QUESTS_STORAGE_KEYS.SESSION_HISTORY,
      JSON.stringify([
        sampleSessionJson,
        { ...sampleSessionJson, id: "sq-active", status: "active" }, // duplicate ID
      ])
    );

    const candidates = scanSameOriginQuestsStorage(storage);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].handoff.sessionId).toBe("sq-active");
    expect(candidates[0].sourceSlot).toBe("active");
    expect(candidates[1].handoff.sessionId).toBe("sq-session-01");
    expect(candidates[1].trackPoints).toHaveLength(2);
  });

  it("parses exported sanpo-quests JSON and walk memo text formats", () => {
    const jsonRes = parseSanpoQuestsTextOrJson(JSON.stringify(sampleSessionJson));
    expect(jsonRes.ok).toBe(true);
    if (jsonRes.ok) {
      expect(jsonRes.candidate.handoff.totalScore).toBe(135);
      expect(jsonRes.candidate.handoff.difficultyLabel).toBe("スタンダード");
      expect(jsonRes.candidate.handoff.ruleSummaries).toHaveLength(2);
      expect(jsonRes.candidate.trackPoints).toHaveLength(2);
    }

    const memoText = `【Sanpo Quests 散歩メモ】
日時: 2026/11/30 14:30
条件: ハード / オープン / ソロ
徒歩距離: 6.40 km
最終スコア: 150pt（基礎点 100pt）

■ 縛りルール結果
1. 知らない商店街を歩く : +30pt [達成×1]
2. カフェで一息つく : +20pt [達成×1]

■ 散歩メモ
駅前の焼き菓子が美味しかった`;

    const textRes = parseSanpoQuestsTextOrJson(memoText);
    expect(textRes.ok).toBe(true);
    if (textRes.ok) {
      expect(textRes.candidate.handoff.totalScore).toBe(150);
      expect(textRes.candidate.handoff.baseScore).toBe(100);
      expect(textRes.candidate.handoff.distanceMeters).toBe(6400);
      expect(textRes.candidate.handoff.ruleSummaries).toHaveLength(2);
      expect(textRes.candidate.handoff.memo).toBe("駅前の焼き菓子が美味しかった");
    }
  });

  it("builds a combined walk diary summary with both rewards and quests sections", () => {
    const parsed = parseSanpoQuestsTextOrJson(JSON.stringify(sampleSessionJson));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const walk: WalkInput = {
      id: "walk-1",
      date: "2026-11-30",
      title: "週末クエストさんぽ",
      plannedFareYen: 900,
      actualFareYen: 180,
      sustenanceCostYen: 220,
      rewardSpentYen: 300,
      distanceKm: 7.42,
      steps: 10388,
      durationMinutes: 105,
      detourCount: 4,
      questHandoff: parsed.candidate.handoff,
    };

    const text = buildCombinedSummaryText({
      mode: "single",
      walks: [walk],
      rules: DEFAULT_RULES,
    });

    expect(text).toContain("週末クエストさんぽ");
    expect(text).toContain("浮いた交通費（グロス）：720 円");
    expect(text).toContain("ご褒美残余枠：420 円（使用済みご褒美：300 円）");
    expect(text).toContain("補給コスト（別枠・減額対象外）：220 円");
    expect(text).toContain("最終スコア：135pt（基礎点 100pt）");
    expect(text).toContain("踏切を2回わたる：+25pt [達成×1]");
    expect(text).toContain("商店街の路地が面白かった");
    expect(text).toContain("#SanpoRewards #SanpoQuests");
  });

  it("tolerates empty track, missing rules, eventLogs memos, warpSegments, and large distances", () => {
    const resilientSession = {
      id: "sq-long-warp-01",
      startedAt: "2026-12-01T00:00:00Z",
      completedAt: "2026-12-01T06:30:00Z",
      totalDistanceMeters: 42195,
      track: [],
      memo: "",
      eventLogs: [
        { type: "memo", memo: "川沿いのパン屋で休憩" },
        { type: "note", text: "夕方の商店街が最高だった" },
        { type: "memo", memo: "川沿いのパン屋で休憩" }, // duplicate
        { type: "system" }, // no text
        "ゴール前でコーヒー",
      ],
      warpSegments: [
        { from: "A駅", to: "B駅", distanceMeters: 4800 },
        { label: "地下鉄移動", distanceKm: 2.2 },
      ],
    };

    const parsed = parseSanpoQuestsSessionObject(resilientSession, "json");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.candidate.trackPoints).toEqual([]);
    expect(parsed.candidate.handoff.sessionId).toBe("sq-long-warp-01");
    expect(parsed.candidate.handoff.distanceMeters).toBe(42195);
    expect(parsed.candidate.handoff.durationMinutes).toBe(390);
    expect(parsed.candidate.handoff.warpSegmentCount).toBe(2);
    expect(parsed.candidate.handoff.warpDistanceMeters).toBe(7000);
    expect(parsed.candidate.handoff.memo).toBe(
      "川沿いのパン屋で休憩 / 夕方の商店街が最高だった / ゴール前でコーヒー"
    );

    const walk = adaptQuestCandidateToWalk(parsed.candidate, {
      farePerKmYen: 65,
      walkId: "walk-test-long",
    });

    expect(walk).toMatchObject({
      id: "walk-test-long",
      date: "2026-12-01",
      distanceKm: 42.2,
      plannedFareYen: 2743, // Math.round(42.2 * 65)
      actualFareYen: 0,
      sustenanceCostYen: 0,
      rewardSpentYen: 0,
      steps: 59080, // Math.round(42.2 * 1400)
      durationMinutes: 390,
      sourceApp: "sanpo-quests",
      sourceSessionId: "sq-long-warp-01",
      needsCostReview: true,
    });
    expect(walk.title).toContain("川沿いのパン屋で休憩");

    const summary = summarizeWalks([walk]);
    expect(summary.grossSavedFareYen).toBe(2743);
    expect(summary.rewardRemainingYen).toBe(2743);
  });

  it("computes distance and duration from track points when totalDistanceMeters is omitted", () => {
    const trackOnlySession = {
      id: "sq-track-fallback",
      track: [
        { latitude: 35.6812, longitude: 139.7671, timestamp: 1764550800000 },
        { latitude: 35.6902, longitude: 139.7671, timestamp: 1764552600000 },
      ],
    };

    const parsed = parseSanpoQuestsSessionObject(trackOnlySession, "json");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.candidate.trackPoints).toHaveLength(2);
    expect(parsed.candidate.handoff.distanceMeters).toBeGreaterThan(900);
    expect(parsed.candidate.handoff.durationMinutes).toBe(30);

    const walk = adaptQuestCandidateToWalk(parsed.candidate, {
      farePerKmYen: 80,
    });
    expect(walk.distanceKm).toBeCloseTo(1.0, 1);
    expect(walk.plannedFareYen).toBe(80);
    expect(walk.needsCostReview).toBe(true);
  });

  it("parses JSON arrays and wrapper payloads while skipping broken/duplicate items", () => {
    const batchJson = JSON.stringify([
      sampleSessionJson,
      { ...sampleSessionJson, id: "sq-session-02", totalDistanceMeters: "3200", memo: "2件目" },
      { ...sampleSessionJson, id: "sq-session-01" }, // duplicate
      { foo: "not-a-session" }, // invalid
      null,
    ]);

    const res = parseSanpoQuestsImportInput(batchJson);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.candidates).toHaveLength(2);
    expect(res.skippedCount).toBe(3);
    expect(res.candidates.map((c) => c.handoff.sessionId)).toEqual([
      "sq-session-01",
      "sq-session-02",
    ]);
    expect(res.candidates[1].handoff.distanceMeters).toBe(3200);

    const invalid = parseSanpoQuestsImportInput('{"foo":"bar"}');
    expect(invalid.ok).toBe(false);
  });

  it("detects duplicate imported sessions via sourceSessionId or questHandoff.sessionId", () => {
    const parsed = parseSanpoQuestsSessionObject(sampleSessionJson, "json");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const importedWalk = adaptQuestCandidateToWalk(parsed.candidate, {
      farePerKmYen: 65,
      walkId: "walk-imported-1",
    });

    const legacyLinkedWalk: WalkInput = {
      id: "walk-legacy-linked",
      date: "2026-11-29",
      title: "旧形式リンク",
      plannedFareYen: 400,
      actualFareYen: 0,
      sustenanceCostYen: 0,
      rewardSpentYen: 0,
      distanceKm: 5,
      steps: 7000,
      durationMinutes: 60,
      detourCount: 1,
      questHandoff: {
        ...parsed.candidate.handoff,
        sessionId: "sq-legacy-99",
      },
    };

    expect(
      findExistingWalkBySessionId([importedWalk, legacyLinkedWalk], "sq-session-01")?.id
    ).toBe("walk-imported-1");
    expect(
      findExistingWalkBySessionId([importedWalk, legacyLinkedWalk], "sq-legacy-99")?.id
    ).toBe("walk-legacy-linked");
    expect(
      findExistingWalkBySessionId([importedWalk, legacyLinkedWalk], "sq-not-found")
    ).toBeNull();
  });
});
