import { describe, expect, it } from "vitest";
import { summarizeWalks } from "./calculator";
import {
  DRAFT_WALK_TARGET_ID,
  confirmQuickPick,
  getConfirmedQuickPicks,
  getPendingQuickPicks,
} from "./quickPick";
import { createQuickPickDraft } from "./storage";
import { WalkInput } from "./types";

const sampleWalk: WalkInput = {
  id: "walk-1",
  date: "2026-11-30",
  title: "下町さんぽ",
  plannedFareYen: 800,
  actualFareYen: 0,
  sustenanceCostYen: 150,
  rewardSpentYen: 0,
  distanceKm: 7.0,
  steps: 9800,
  durationMinutes: 90,
  detourCount: 2,
};

describe("2-step quick-pick flow", () => {
  it("creates pending drafts and filters pending/confirmed counts accurately", () => {
    const p1 = createQuickPickDraft("reward", { id: "qp-1", memo: "たい焼き" });
    const p2 = createQuickPickDraft("sustenance", { id: "qp-2", memo: "スポーツドリンク" });
    const c1 = {
      ...createQuickPickDraft("reward", { id: "qp-3" }),
      status: "confirmed" as const,
      amountYen: 450,
    };

    expect(getPendingQuickPicks([p1, p2, c1])).toHaveLength(2);
    expect(getConfirmedQuickPicks([p1, p2, c1])).toHaveLength(1);
  });

  it("confirms a reward quick-pick onto an existing walk and reduces reward remaining balance", () => {
    const draft = createQuickPickDraft("sustenance", {
      id: "qp-r1",
      memo: "カフェラテ",
    });

    // User changes category to reward when confirming amount
    const res = confirmQuickPick([sampleWalk], {
      item: draft,
      amountYen: 520,
      category: "reward",
      memo: "カフェラテ＆クッキー",
      targetWalkId: "walk-1",
    });

    expect(res.confirmedItem.status).toBe("confirmed");
    expect(res.confirmedItem.amountYen).toBe(520);
    expect(res.confirmedItem.category).toBe("reward");
    expect(res.draftRewardDeltaYen).toBe(0);

    const summary = summarizeWalks(res.updatedWalks);
    expect(summary.rewardSpentYen).toBe(520);
    expect(summary.rewardRemainingYen).toBe(280);
    expect(summary.sustenanceCostYen).toBe(150);
  });

  it("confirms a sustenance quick-pick without subtracting from reward budget", () => {
    const draft = createQuickPickDraft("sustenance", {
      id: "qp-s1",
      memo: "塩タブレット",
    });

    const res = confirmQuickPick([sampleWalk], {
      item: draft,
      amountYen: 210,
      category: "sustenance",
      targetWalkId: "walk-1",
    });

    const summary = summarizeWalks(res.updatedWalks);
    expect(summary.sustenanceCostYen).toBe(360);
    expect(summary.rewardSpentYen).toBe(0);
    expect(summary.rewardRemainingYen).toBe(800);
  });

  it("routes confirmed quick-pick amount to draft form when targetWalkId is __draft__", () => {
    const draft = createQuickPickDraft("reward", { id: "qp-d1" });
    const res = confirmQuickPick([sampleWalk], {
      item: draft,
      amountYen: 600,
      category: "reward",
      targetWalkId: DRAFT_WALK_TARGET_ID,
    });

    expect(res.draftRewardDeltaYen).toBe(600);
    expect(res.draftSustenanceDeltaYen).toBe(0);
    expect(res.updatedWalks[0].rewardSpentYen).toBe(0);
  });
});
