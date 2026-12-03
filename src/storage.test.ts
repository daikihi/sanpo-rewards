import { describe, expect, it } from "vitest";
import {
  STORAGE_KEY_QUICK_PICKS,
  STORAGE_KEY_RULES,
  STORAGE_KEY_SETTINGS,
  STORAGE_KEY_WALKS,
  StorageLike,
  createQuickPickDraft,
  loadActiveTrack,
  loadQuickPicks,
  loadRules,
  loadSettings,
  loadWalks,
  normalizeQuestHandoff,
  normalizeQuickPick,
  normalizeTrackPoint,
  normalizeWalk,
  saveActiveTrack,
  saveQuickPicks,
  saveSettings,
  saveWalks,
} from "./storage";
import { CURRENT_SCHEMA_VERSION, DEFAULT_FARE_PER_KM_YEN } from "./types";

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

describe("v0.2 storage schema & nullable migration", () => {
  it("migrates v0.1 WalkInput records without new v0.2 fields safely", () => {
    const storage = createMemoryStorage();
    const v1Data = [
      {
        id: "walk-v1-1",
        date: "2026-10-01",
        title: "v0.1 の古い記録",
        plannedFareYen: 520,
        actualFareYen: 160,
        sustenanceCostYen: 150,
        rewardSpentYen: 0,
        distanceKm: 6.0,
        // steps omitted (v0.1 early data)
        durationMinutes: 75,
        detourCount: 2,
      },
      null,
      "broken-entry",
      { id: "sample-1", title: "サンプル混入", distanceKm: 5 },
    ];
    storage.setItem(STORAGE_KEY_WALKS, JSON.stringify(v1Data));

    const walks = loadWalks(storage);
    expect(walks).toHaveLength(1);
    expect(walks[0]).toMatchObject({
      id: "walk-v1-1",
      title: "v0.1 の古い記録",
      plannedFareYen: 520,
      actualFareYen: 160,
      sustenanceCostYen: 150,
      rewardSpentYen: 0,
      distanceKm: 6.0,
      steps: 8400, // 6.0 * 1400
      durationMinutes: 75,
      detourCount: 2,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      memo: "",
      sourceApp: null,
      sourceSessionId: null,
      needsCostReview: false,
      trackPoints: [],
      quickPicks: [],
      questHandoff: null,
    });
  });

  it("skips corrupted track points and invalid quick picks inside walk records", () => {
    const migrated = normalizeWalk(
      {
        id: "walk-v2-mixed",
        date: "2026-11-30",
        title: "混在データ",
        distanceKm: 4.5,
        trackPoints: [
          { lat: 35.6812, lng: 139.7671, timestamp: "2026-11-30T10:00:00Z" },
          { lat: 999, lng: 139.7671, timestamp: "2026-11-30T10:01:00Z" },
          "invalid",
        ],
        quickPicks: [
          {
            id: "qp-1",
            category: "sustenance",
            status: "confirmed",
            amountYen: 160,
            memo: "麦茶",
            createdAt: "2026-11-30T10:05:00Z",
          },
          42,
        ],
        questHandoff: {
          sessionId: "sq-1",
          totalScore: 145,
          ruleSummaries: [{ ruleId: "r1", title: "線路を渡る", scoreDelta: 20, bonusCount: 1, penaltyCount: 0 }],
          memo: "楽しかった",
        },
      },
      0
    );

    expect(migrated).not.toBeNull();
    expect(migrated?.trackPoints).toHaveLength(1);
    expect(migrated?.quickPicks).toHaveLength(1);
    expect(migrated?.quickPicks?.[0].memo).toBe("麦茶");
    expect(migrated?.questHandoff?.sessionId).toBe("sq-1");
    expect(migrated?.questHandoff?.totalScore).toBe(145);
  });

  it("handles malformed JSON in localStorage gracefully without throwing", () => {
    const storage = createMemoryStorage();
    storage.setItem(STORAGE_KEY_WALKS, "{broken json");
    storage.setItem(STORAGE_KEY_RULES, "not-an-array");
    storage.setItem(STORAGE_KEY_QUICK_PICKS, "{invalid");
    storage.setItem(STORAGE_KEY_SETTINGS, "{invalid");

    expect(loadWalks(storage)).toEqual([]);
    expect(loadRules(storage).length).toBeGreaterThan(0);
    expect(loadQuickPicks(storage)).toEqual([]);
    expect(loadSettings(storage)).toEqual({ farePerKmYen: DEFAULT_FARE_PER_KM_YEN });
  });

  it("creates and persists quick-pick draft items with nullable amount", () => {
    const storage = createMemoryStorage();
    const draft = createQuickPickDraft("reward", {
      memo: "駅の焼き菓子",
      location: { lat: 35.68, lng: 139.76 },
      now: new Date("2026-11-30T02:00:00Z"),
      id: "qp-test-1",
    });

    expect(draft.status).toBe("pending");
    expect(draft.amountYen).toBeNull();
    expect(draft.category).toBe("reward");

    saveQuickPicks([draft], storage);
    const loaded = loadQuickPicks(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toEqual(draft);
  });

  it("persists walks, settings, and active track points cleanly", () => {
    const storage = createMemoryStorage();
    saveSettings({ farePerKmYen: 80 }, storage);
    expect(loadSettings(storage)).toEqual({ farePerKmYen: 80 });

    const points = [
      { lat: 35.6812, lng: 139.7671, timestamp: "2026-11-30T01:00:00Z", source: "manual" as const },
      { lat: 35.6895, lng: 139.6917, timestamp: "2026-11-30T01:45:00Z", source: "auto" as const },
    ];
    saveActiveTrack(points, storage);
    expect(loadActiveTrack(storage)).toEqual(points);

    const walk = normalizeWalk(
      {
        id: "w-1",
        date: "2026-11-30",
        title: "保存テスト",
        distanceKm: 5.2,
        trackPoints: points,
      },
      0
    );
    expect(walk).not.toBeNull();
    if (walk) {
      saveWalks([walk], storage);
      const reloaded = loadWalks(storage);
      expect(reloaded).toHaveLength(1);
      expect(reloaded[0].trackPoints).toHaveLength(2);
    }
  });

  it("validates track points, quick picks, and quest handoffs defensively", () => {
    expect(normalizeTrackPoint({ lat: "nan", lng: 139 })).toBeNull();
    expect(normalizeQuickPick(null, 0)).toBeNull();
    expect(normalizeQuestHandoff({ totalScore: 100 })).toBeNull();
  });

  it("backfills sourceApp/sourceSessionId from questHandoff and round-trips needsCostReview & memo", () => {
    const storage = createMemoryStorage();
    const rawWalks = [
      {
        id: "walk-legacy-quest",
        date: "2026-11-28",
        title: "v0.2 初期の連携記録",
        plannedFareYen: 520,
        actualFareYen: 0,
        sustenanceCostYen: 140,
        rewardSpentYen: 300,
        distanceKm: 8.0,
        durationMinutes: 90,
        detourCount: 1,
        // sourceApp / sourceSessionId / needsCostReview / memo omitted
        questHandoff: {
          sourceApp: "sanpo-quests",
          sessionId: "sq-backfill-01",
          totalScore: 115,
          ruleSummaries: [],
          memo: "旧メタメモ",
        },
      },
      {
        id: "walk-needs-review",
        date: "2026-12-01",
        title: "取込直後ウォーク",
        plannedFareYen: 650,
        actualFareYen: 0,
        sustenanceCostYen: 0,
        rewardSpentYen: 0,
        distanceKm: 10.0,
        durationMinutes: 120,
        detourCount: 0,
        memo: "あとからカフェ代を入れる",
        sourceApp: "sanpo-quests",
        sourceSessionId: "sq-review-02",
        needsCostReview: true,
        questHandoff: {
          sourceApp: "sanpo-quests",
          sessionId: "sq-review-02",
          totalScore: 140,
          warpSegmentCount: 1,
          warpDistanceMeters: 3100,
          durationMinutes: 120,
          eventLogMemos: ["駅前のコーヒー"],
          ruleSummaries: [],
          memo: "あとからカフェ代を入れる",
        },
      },
    ];

    storage.setItem(STORAGE_KEY_WALKS, JSON.stringify(rawWalks));
    const loaded = loadWalks(storage);
    expect(loaded).toHaveLength(2);

    expect(loaded[0]).toMatchObject({
      id: "walk-legacy-quest",
      sourceApp: "sanpo-quests",
      sourceSessionId: "sq-backfill-01",
      needsCostReview: false,
      memo: "",
    });

    expect(loaded[1]).toMatchObject({
      id: "walk-needs-review",
      sourceApp: "sanpo-quests",
      sourceSessionId: "sq-review-02",
      needsCostReview: true,
      memo: "あとからカフェ代を入れる",
    });
    expect(loaded[1].questHandoff?.warpSegmentCount).toBe(1);
    expect(loaded[1].questHandoff?.warpDistanceMeters).toBe(3100);
    expect(loaded[1].questHandoff?.eventLogMemos).toEqual(["駅前のコーヒー"]);
  });
});
