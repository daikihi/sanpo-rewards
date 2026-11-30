import { applyExpenseToWalk } from "./calculator";
import {
  QuickPickCategory,
  QuickPickItem,
  WalkInput,
} from "./types";

export const DRAFT_WALK_TARGET_ID = "__draft__";

export function getPendingQuickPicks(
  items: readonly QuickPickItem[]
): QuickPickItem[] {
  return items.filter((item) => item.status === "pending");
}

export function getConfirmedQuickPicks(
  items: readonly QuickPickItem[]
): QuickPickItem[] {
  return items.filter((item) => item.status === "confirmed");
}

export interface ConfirmQuickPickParams {
  item: QuickPickItem;
  amountYen: number;
  category: QuickPickCategory;
  memo?: string;
  targetWalkId: string;
  now?: Date;
}

export interface ConfirmQuickPickResult {
  confirmedItem: QuickPickItem;
  updatedWalks: WalkInput[];
  draftRewardDeltaYen: number;
  draftSustenanceDeltaYen: number;
}

/**
 * Confirms a pending quick-pick item and applies its amount either to an existing walk
 * or to the new-walk draft form (keeping sustenance separate from reward budget).
 */
export function confirmQuickPick(
  walks: readonly WalkInput[],
  params: ConfirmQuickPickParams
): ConfirmQuickPickResult {
  const safeAmount = Math.max(0, Math.round(Number(params.amountYen) || 0));
  const nowIso = (params.now ?? new Date()).toISOString();

  const confirmedItem: QuickPickItem = {
    ...params.item,
    category: params.category,
    status: "confirmed",
    amountYen: safeAmount,
    memo: params.memo !== undefined ? params.memo.trim() : params.item.memo,
    confirmedAt: nowIso,
    appliedWalkId: params.targetWalkId,
  };

  if (params.targetWalkId === DRAFT_WALK_TARGET_ID) {
    return {
      confirmedItem,
      updatedWalks: [...walks],
      draftRewardDeltaYen: params.category === "reward" ? safeAmount : 0,
      draftSustenanceDeltaYen: params.category === "sustenance" ? safeAmount : 0,
    };
  }

  const targetExists = walks.some((w) => w.id === params.targetWalkId);
  if (!targetExists) {
    return {
      confirmedItem: {
        ...confirmedItem,
        appliedWalkId: DRAFT_WALK_TARGET_ID,
      },
      updatedWalks: [...walks],
      draftRewardDeltaYen: params.category === "reward" ? safeAmount : 0,
      draftSustenanceDeltaYen: params.category === "sustenance" ? safeAmount : 0,
    };
  }

  const updatedWalks = walks.map((walk) =>
    walk.id === params.targetWalkId
      ? applyExpenseToWalk(walk, params.category, safeAmount, confirmedItem)
      : walk
  );

  return {
    confirmedItem,
    updatedWalks,
    draftRewardDeltaYen: 0,
    draftSustenanceDeltaYen: 0,
  };
}

export function formatQuickPickTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
