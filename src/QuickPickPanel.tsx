import React, { useEffect, useId, useRef, useState } from "react";
import {
  DRAFT_WALK_TARGET_ID,
  formatQuickPickTime,
  getConfirmedQuickPicks,
  getPendingQuickPicks,
} from "./quickPick";
import {
  QuickPickCategory,
  QuickPickItem,
  WalkInput,
} from "./types";

interface QuickPickPanelProps {
  items: QuickPickItem[];
  walks: WalkInput[];
  defaultTargetWalkId: string;
  sectionRef?: React.RefObject<HTMLElement>;
  focusTrigger?: number;
  onQuickAdd: (category: QuickPickCategory, memo: string) => void;
  onConfirm: (params: {
    item: QuickPickItem;
    amountYen: number;
    category: QuickPickCategory;
    memo: string;
    targetWalkId: string;
  }) => void;
  onDelete: (id: string) => void;
}

interface PendingRowDraft {
  amountText: string;
  category: QuickPickCategory;
  memo: string;
  targetWalkId: string;
  error: string;
}

export function QuickPickPanel({
  items,
  walks,
  defaultTargetWalkId,
  sectionRef,
  focusTrigger = 0,
  onQuickAdd,
  onConfirm,
  onDelete,
}: QuickPickPanelProps) {
  const memoInputId = useId();
  const [quickMemo, setQuickMemo] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [rowDrafts, setRowDrafts] = useState<Record<string, PendingRowDraft>>({});
  const firstAmountInputRef = useRef<HTMLInputElement>(null);

  const pendingItems = getPendingQuickPicks(items);
  const confirmedItems = getConfirmedQuickPicks(items);
  const resolvedDefaultTarget =
    walks.some((w) => w.id === defaultTargetWalkId)
      ? defaultTargetWalkId
      : walks[0]?.id ?? DRAFT_WALK_TARGET_ID;

  useEffect(() => {
    if (focusTrigger > 0) {
      firstAmountInputRef.current?.focus({ preventScroll: true });
    }
  }, [focusTrigger]);

  const getRowDraft = (item: QuickPickItem): PendingRowDraft => {
    const existing = rowDrafts[item.id];
    if (existing) {
      const targetStillValid =
        existing.targetWalkId === DRAFT_WALK_TARGET_ID ||
        walks.some((w) => w.id === existing.targetWalkId);
      return targetStillValid
        ? existing
        : { ...existing, targetWalkId: resolvedDefaultTarget };
    }
    return {
      amountText: item.amountYen !== null ? String(item.amountYen) : "",
      category: item.category,
      memo: item.memo,
      targetWalkId: resolvedDefaultTarget,
      error: "",
    };
  };

  const updateRowDraft = (
    item: QuickPickItem,
    patch: Partial<PendingRowDraft>
  ) => {
    setRowDrafts((prev) => ({
      ...prev,
      [item.id]: {
        ...getRowDraft(item),
        ...patch,
      },
    }));
  };

  const handleTap = (category: QuickPickCategory) => {
    const trimmed = quickMemo.trim();
    onQuickAdd(category, trimmed);
    setQuickMemo("");
    const label = category === "reward" ? "ご褒美ポチッ" : "補給ポチッ";
    setStatusMessage(
      `${label}を仮登録しました（あとから金額を入力できます）${trimmed ? `：${trimmed}` : ""}`
    );
  };

  const handleConfirmSubmit = (
    e: React.FormEvent,
    item: QuickPickItem
  ) => {
    e.preventDefault();
    const draft = getRowDraft(item);
    const trimmedAmount = draft.amountText.trim();
    const parsed = Number(trimmedAmount);
    if (!trimmedAmount || !Number.isFinite(parsed) || parsed < 0) {
      updateRowDraft(item, { error: "0円以上の金額を入力してください" });
      return;
    }

    onConfirm({
      item,
      amountYen: Math.round(parsed),
      category: draft.category,
      memo: draft.memo,
      targetWalkId: draft.targetWalkId,
    });

    setRowDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });

    const catLabel =
      draft.category === "reward" ? "ご褒美支出" : "補給コスト（別枠）";
    setStatusMessage(
      `${Math.round(parsed).toLocaleString()}円を${catLabel}として確定・反映しました`
    );
  };

  return (
    <section
      ref={sectionRef}
      id="quick-pick-panel"
      className="panel-card quick-pick-panel"
      aria-label="歩き中のワンタップ仮登録とあとから金額確定"
    >
      <div className="section-header">
        <div>
          <h2 className="section-title">
            <span aria-hidden="true">⚡</span>
            <span>買ったときにポチッ（あとから金額入力）</span>
          </h2>
          <p className="chart-subtitle">
            散歩中はボタンを1回押すだけ。金額や種別（ご褒美 / 補給）は休憩中や帰宅後にまとめて確定できます。
          </p>
        </div>
        {pendingItems.length > 0 && (
          <span className="pending-count-pill">
            未入力 {pendingItems.length} 件
          </span>
        )}
      </div>

      {/* Step 1: One-tap draft registration */}
      <div className="quick-pick-step1">
        <div className="quick-pick-buttons">
          <button
            type="button"
            className="quick-tap-button quick-tap-button--reward"
            onClick={() => handleTap("reward")}
          >
            <span className="quick-tap-emoji" aria-hidden="true">🍰</span>
            <span className="quick-tap-text">
              <strong>ご褒美ポチッ</strong>
              <small>カフェ・パン・スイーツなど</small>
            </span>
          </button>
          <button
            type="button"
            className="quick-tap-button quick-tap-button--sustenance"
            onClick={() => handleTap("sustenance")}
          >
            <span className="quick-tap-emoji" aria-hidden="true">💧</span>
            <span className="quick-tap-text">
              <strong>補給ポチッ</strong>
              <small>水分・飴・グミ（ご褒美枠から減らない）</small>
            </span>
          </button>
        </div>

        <div className="quick-pick-memo-row">
          <label htmlFor={memoInputId} className="quick-pick-memo-label">
            ひとことメモ（任意・空のままでもポチッOK）
          </label>
          <input
            id={memoInputId}
            type="text"
            value={quickMemo}
            onChange={(e) => setQuickMemo(e.target.value)}
            placeholder="例：駅前のあんぱん、自販機の麦茶"
            className="quick-pick-memo-input"
          />
        </div>

        {statusMessage && (
          <p className="quick-pick-status" role="status" aria-live="polite">
            {statusMessage}
          </p>
        )}
      </div>

      {/* Step 2: Confirm pending items */}
      {pendingItems.length > 0 && (
        <div className="quick-pick-pending-section">
          <h3 className="quick-pick-subheading">
            <span aria-hidden="true">🏷️</span>
            <span>金額が未入力のポチッ（{pendingItems.length} 件）</span>
          </h3>
          <ul className="quick-pick-list">
            {pendingItems.map((item, idx) => {
              const draft = getRowDraft(item);
              const isReward = draft.category === "reward";
              return (
                <li
                  key={item.id}
                  className={`quick-pick-item quick-pick-item--${draft.category}`}
                >
                  <form
                    className="quick-pick-confirm-form"
                    onSubmit={(e) => handleConfirmSubmit(e, item)}
                    noValidate
                  >
                    <div className="quick-pick-item-head">
                      <span className="quick-pick-time">
                        {formatQuickPickTime(item.createdAt)}
                      </span>
                      {item.location && (
                        <span className="quick-pick-loc-chip">
                          <span aria-hidden="true">📍</span>位置記録あり
                        </span>
                      )}
                      <div
                        className="quick-pick-category-toggle"
                        role="group"
                        aria-label="種別選択"
                      >
                        <button
                          type="button"
                          className={`category-toggle-btn${isReward ? " is-active is-reward" : ""}`}
                          aria-pressed={isReward}
                          onClick={() =>
                            updateRowDraft(item, { category: "reward" })
                          }
                        >
                          🍰 ご褒美
                        </button>
                        <button
                          type="button"
                          className={`category-toggle-btn${!isReward ? " is-active is-sustenance" : ""}`}
                          aria-pressed={!isReward}
                          onClick={() =>
                            updateRowDraft(item, { category: "sustenance" })
                          }
                        >
                          💧 補給（別枠）
                        </button>
                      </div>
                    </div>

                    <div className="quick-pick-confirm-fields">
                      <label className="quick-pick-field quick-pick-field--amount">
                        <span>金額（円）</span>
                        <input
                          ref={idx === 0 ? firstAmountInputRef : undefined}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          placeholder="例: 480"
                          value={draft.amountText}
                          aria-invalid={draft.error ? "true" : undefined}
                          onChange={(e) =>
                            updateRowDraft(item, {
                              amountText: e.target.value,
                              error: "",
                            })
                          }
                        />
                      </label>

                      <label className="quick-pick-field quick-pick-field--memo">
                        <span>メモ</span>
                        <input
                          type="text"
                          placeholder="買ったものメモ"
                          value={draft.memo}
                          onChange={(e) =>
                            updateRowDraft(item, { memo: e.target.value })
                          }
                        />
                      </label>

                      <label className="quick-pick-field quick-pick-field--target">
                        <span>反映先</span>
                        <select
                          value={draft.targetWalkId}
                          onChange={(e) =>
                            updateRowDraft(item, {
                              targetWalkId: e.target.value,
                            })
                          }
                        >
                          {walks.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.date} {w.title}
                            </option>
                          ))}
                          <option value={DRAFT_WALK_TARGET_ID}>
                            ＋ 新規ウォークの下書きへ加算
                          </option>
                        </select>
                      </label>

                      <div className="quick-pick-row-actions">
                        <button type="submit" className="primary-button quick-confirm-btn">
                          確定して反映
                        </button>
                        <button
                          type="button"
                          className="delete-outline-button"
                          onClick={() => onDelete(item.id)}
                          aria-label={`${formatQuickPickTime(item.createdAt)} の仮登録を削除`}
                        >
                          削除
                        </button>
                      </div>
                    </div>

                    {draft.error && (
                      <p className="quick-pick-error" role="alert">
                        {draft.error}
                      </p>
                    )}
                  </form>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Confirmed history */}
      {confirmedItems.length > 0 && (
        <details className="chart-table-details">
          <summary>確定済みのポチッ履歴を見る（{confirmedItems.length}件）</summary>
          <ul className="quick-pick-history-list">
            {confirmedItems.slice(0, 15).map((item) => (
              <li key={item.id} className="quick-pick-history-item">
                <span className="quick-pick-history-main">
                  <span className="quick-pick-time">
                    {formatQuickPickTime(item.createdAt)}
                  </span>
                  <span
                    className={`history-cat-chip history-cat-chip--${item.category}`}
                  >
                    {item.category === "reward" ? "🍰 ご褒美" : "💧 補給"}
                  </span>
                  <strong>{(item.amountYen ?? 0).toLocaleString()}円</strong>
                  {item.memo && <span className="history-memo">{item.memo}</span>}
                </span>
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={() => onDelete(item.id)}
                >
                  履歴から消す
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
