import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { calculateTrackDistanceKm, estimateFareFromKm } from "./calculator";
import {
  QuestImportCandidate,
  buildCombinedSummaryText,
  findExistingWalkBySessionId,
  formatQuestDistanceKm,
  parseSanpoQuestsImportInput,
  scanSameOriginQuestsStorage,
} from "./questsSync";
import {
  QuestHandoff,
  RewardRule,
  WalkInput,
  WalkSummary,
} from "./types";

export interface ImportFeedbackState {
  walkId: string;
  walkTitle: string;
  date: string;
  sessionId: string;
  distanceKm: number;
  totalScore: number;
  estimatedSavedFareYen: number;
  memo: string;
  importedCount: number;
  wasDuplicate: boolean;
}

interface QuestsSyncPanelProps {
  mode: "single" | "cumulative";
  targetWalks: WalkInput[];
  primaryWalk: WalkInput | null;
  allWalks: WalkInput[];
  rules: RewardRule[];
  summary: WalkSummary;
  farePerKmYen: number;
  onOpenSettings: () => void;
  draftQuestHandoff: QuestHandoff | null;
  importFeedback: ImportFeedbackState | null;
  onDismissImportFeedback: () => void;
  onFocusWalk: (walkId: string, options?: { openEditor?: boolean }) => void;
  onFocusRewards: () => void;
  onImportAsNewWalk: (candidate: QuestImportCandidate) => void;
  onImportBatch: (candidates: QuestImportCandidate[]) => void;
  onAttachToWalk: (
    walkId: string,
    candidate: QuestImportCandidate,
    includeDistanceAndTrack: boolean
  ) => void;
  onApplyToDraft: (
    candidate: QuestImportCandidate,
    includeDistanceAndTrack: boolean
  ) => void;
  onDetachFromWalk: (walkId: string) => void;
}

const copyTimers = new WeakMap<HTMLButtonElement, number>();
let lastCopyAnnouncement = "";

function legacyCopy(text: string): boolean {
  const previousFocus = document.activeElement as HTMLElement | null;
  const field = Object.assign(document.createElement("textarea"), {
    value: text,
  });
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } finally {
    field.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

function reportCopyResult(button: HTMLButtonElement, ok: boolean): void {
  const tip = button.nextElementSibling as HTMLElement | null;
  const existingTimer = copyTimers.get(button);
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer);
  }
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");

  let message = ok ? "コピーしました" : "コピーできませんでした";
  if (message === lastCopyAnnouncement) {
    message += "\u00A0";
  }
  lastCopyAnnouncement = message;

  if (tip) {
    tip.textContent = "";
  }
  void button.offsetWidth;
  button.setAttribute(ok ? "data-copied" : "data-failed", "");

  if (tip) {
    window.requestAnimationFrame(() => {
      tip.textContent = message;
    });
  }

  const timerId = window.setTimeout(() => {
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    if (tip) {
      tip.textContent = "";
    }
  }, 2200);
  copyTimers.set(button, timerId);
}

async function copyTargetText(
  button: HTMLButtonElement,
  target: HTMLElement
): Promise<void> {
  const text = target.matches("input, textarea")
    ? (target as HTMLInputElement | HTMLTextAreaElement).value
    : (target.innerText || target.textContent || "").trim();
  if (!text) return;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else if (!legacyCopy(text)) {
      throw new Error("Copy failed");
    }
    reportCopyResult(button, true);
  } catch {
    try {
      if (legacyCopy(text)) {
        reportCopyResult(button, true);
      } else {
        reportCopyResult(button, false);
      }
    } catch {
      reportCopyResult(button, false);
    }
  }
}

export function QuestsSyncPanel({
  mode,
  targetWalks,
  primaryWalk,
  allWalks,
  rules,
  summary,
  farePerKmYen,
  onOpenSettings,
  draftQuestHandoff,
  importFeedback,
  onDismissImportFeedback,
  onFocusWalk,
  onFocusRewards,
  onImportAsNewWalk,
  onImportBatch,
  onAttachToWalk,
  onApplyToDraft,
  onDetachFromWalk,
}: QuestsSyncPanelProps) {
  const summaryCodeId = useId();
  const pasteInputId = useId();
  const fileInputId = useId();
  const includeGeoId = useId();

  const [sameOriginCandidates, setSameOriginCandidates] = useState<
    QuestImportCandidate[]
  >(() => scanSameOriginQuestsStorage());
  const [pasteText, setPasteText] = useState("");
  const [parsedCandidates, setParsedCandidates] = useState<
    QuestImportCandidate[]
  >([]);
  const [parseError, setParseError] = useState("");
  const [includeDistanceAndTrack, setIncludeDistanceAndTrack] = useState(true);
  const [syncNotice, setSyncNotice] = useState("");
  const [duplicateConfirmKey, setDuplicateConfirmKey] = useState<string | null>(
    null
  );
  const [manualDetailsOpen, setManualDetailsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Wire Invoker Commands (`command="--copy"`) with single-path fallback when CommandEvent is unsupported
  useEffect(() => {
    const supportsCommandEvent =
      typeof window !== "undefined" && "CommandEvent" in window;

    if (supportsCommandEvent) {
      const handleCommand = (event: Event) => {
        const cmdEvent = event as Event & {
          command?: string;
          source?: HTMLElement | null;
        };
        if (cmdEvent.command !== "--copy") return;
        const button = cmdEvent.source;
        const target = event.target;
        if (
          button instanceof HTMLButtonElement &&
          target instanceof HTMLElement &&
          target.id === summaryCodeId
        ) {
          void copyTargetText(button, target);
        }
      };
      document.addEventListener("command", handleCommand, true);
      return () => {
        document.removeEventListener("command", handleCommand, true);
      };
    }

    const handleClickFallback = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const el = event.target as HTMLElement | null;
      const button = el?.closest<HTMLButtonElement>(
        `button[command="--copy"][commandfor="${CSS.escape(summaryCodeId)}"]`
      );
      if (!button) return;
      const target = document.getElementById(summaryCodeId);
      if (target) {
        void copyTargetText(button, target);
      }
    };
    document.addEventListener("click", handleClickFallback);
    return () => {
      document.removeEventListener("click", handleClickFallback);
    };
  }, [summaryCodeId]);

  const importedSessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of allWalks) {
      if (w.sourceSessionId) {
        ids.add(w.sourceSessionId);
      }
      if (w.questHandoff?.sessionId) {
        ids.add(w.questHandoff.sessionId);
      }
    }
    if (draftQuestHandoff?.sessionId) {
      ids.add(draftQuestHandoff.sessionId);
    }
    return ids;
  }, [allWalks, draftQuestHandoff]);

  const activeQuestHandoff = useMemo(() => {
    if (mode === "single") {
      return primaryWalk?.questHandoff ?? draftQuestHandoff ?? null;
    }
    const latestWithQuest = targetWalks.find((w) => w.questHandoff);
    return latestWithQuest?.questHandoff ?? draftQuestHandoff ?? null;
  }, [mode, primaryWalk, targetWalks, draftQuestHandoff]);

  const combinedSummaryText = useMemo(
    () =>
      buildCombinedSummaryText({
        mode,
        walks: targetWalks,
        rules,
        summary,
        questHandoff: activeQuestHandoff,
      }),
    [mode, targetWalks, rules, summary, activeQuestHandoff]
  );

  const handleRescan = () => {
    const found = scanSameOriginQuestsStorage();
    setSameOriginCandidates(found);
    if (found.length === 0) {
      setManualDetailsOpen(true);
      setSyncNotice(
        "このブラウザ内に Sanpo Quests の結果が見つかりませんでした。下の JSON / 散歩メモ貼り付けから取り込めます。"
      );
    } else {
      setSyncNotice(
        `Sanpo Quests の結果を ${found.length} 件見つけました。「取り込む」を押すと反映されます。`
      );
    }
  };

  const handleParseManualInput = () => {
    const res = parseSanpoQuestsImportInput(pasteText);
    if (!res.ok) {
      setParseError(res.error);
      setParsedCandidates([]);
      return;
    }
    setParseError("");
    setParsedCandidates(res.candidates);
    const skipNote =
      res.skippedCount > 0 ? `（形式外/重複 ${res.skippedCount} 件をスキップ）` : "";
    setSyncNotice(
      `${res.candidates.length} 件の Quests 結果を読み取りました${skipNote}。「取り込んでおさんぽ追加」を押すと履歴とご褒美に反映されます。`
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setPasteText(content);
      const res = parseSanpoQuestsImportInput(content);
      if (!res.ok) {
        setParseError(res.error);
        setParsedCandidates([]);
      } else {
        setParseError("");
        setParsedCandidates(res.candidates);
        setSyncNotice(
          `ファイル「${file.name}」から ${res.candidates.length} 件の Quests 結果を読み取りました。「取り込んでおさんぽ追加」を押してください。`
        );
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    };
    reader.readAsText(file);
  };

  const handleImportNow = (
    candidate: QuestImportCandidate,
    existingWalk: WalkInput | null,
    cardKey: string
  ) => {
    if (existingWalk && duplicateConfirmKey !== cardKey) {
      setDuplicateConfirmKey(cardKey);
      return;
    }
    setDuplicateConfirmKey(null);
    onImportAsNewWalk(candidate);
  };

  const handleExplicitAttach = (candidate: QuestImportCandidate) => {
    if (!primaryWalk) {
      onImportAsNewWalk(candidate);
      return;
    }
    setDuplicateConfirmKey(null);
    onAttachToWalk(primaryWalk.id, candidate, includeDistanceAndTrack);
    setSyncNotice(
      `「${primaryWalk.title}」に sanpo-quests 結果（${candidate.handoff.totalScore}pt）を紐づけました。`
    );
  };

  const handleExplicitDraft = (candidate: QuestImportCandidate) => {
    setDuplicateConfirmKey(null);
    onApplyToDraft(candidate, includeDistanceAndTrack);
    setSyncNotice(
      `クエスト結果（${candidate.handoff.totalScore}pt）を下の追加フォームの下書きへセットしました。`
    );
  };

  const renderCandidateCard = (
    candidate: QuestImportCandidate,
    keyPrefix: string
  ) => {
    const { handoff, trackPoints, statusLabel } = candidate;
    const cardKey = `${keyPrefix}-${handoff.sessionId}`;
    const existingWalk = findExistingWalkBySessionId(allWalks, handoff.sessionId);
    const alreadyImported =
      existingWalk !== null || importedSessionIds.has(handoff.sessionId);
    const awaitingDuplicateConfirm = duplicateConfirmKey === cardKey;
    const km =
      formatQuestDistanceKm(handoff.distanceMeters) ??
      (trackPoints.length >= 2 ? calculateTrackDistanceKm(trackPoints) : null);
    const estFareYen =
      km !== null && km > 0 ? estimateFareFromKm(km, farePerKmYen) : 0;

    return (
      <li
        key={cardKey}
        className={`quest-candidate-card${alreadyImported ? " is-imported" : ""}`}
      >
        <div className="quest-candidate-main">
          <div className="quest-candidate-head">
            <span className="quest-status-chip">{statusLabel}</span>
            <strong>{handoff.totalScore} pt</strong>
            {handoff.difficultyLabel && (
              <span className="metric-chip">{handoff.difficultyLabel}</span>
            )}
            {km !== null && <span className="metric-chip">👟 {km} km</span>}
            {estFareYen > 0 && (
              <span className="metric-chip metric-chip--fare-draft">
                🚃 想定運賃（自動計算）{estFareYen.toLocaleString()}円
              </span>
            )}
            {trackPoints.length >= 2 && (
              <span className="metric-chip">🗺️ 経路 {trackPoints.length}点</span>
            )}
            {(handoff.warpSegmentCount ?? 0) > 0 && (
              <span className="metric-chip">
                🚃 電車移動 {handoff.warpSegmentCount}件
              </span>
            )}
            {alreadyImported && (
              <span className="quest-imported-badge">取り込み済み</span>
            )}
          </div>
          <div className="quest-candidate-meta">
            ID: <code>{handoff.sessionId}</code>
            {handoff.ruleSummaries.length > 0
              ? ` ・ ルール ${handoff.ruleSummaries.length} 件`
              : ""}
            {typeof handoff.durationMinutes === "number" &&
            handoff.durationMinutes > 0
              ? ` ・ ${handoff.durationMinutes}分`
              : ""}
            {handoff.completedAt
              ? ` ・ ${handoff.completedAt.slice(0, 16).replace("T", " ")}`
              : ""}
            {handoff.memo ? ` ・ 「${handoff.memo.slice(0, 36)}」` : ""}
          </div>
          {existingWalk && (
            <p className="quest-duplicate-note">
              おさんぽ「{existingWalk.date} {existingWalk.title}」へ取り込み済み
            </p>
          )}
        </div>
        <div className="quest-candidate-actions">
          {existingWalk ? (
            <>
              <button
                type="button"
                className="secondary-button quest-import-btn"
                onClick={() => onFocusWalk(existingWalk.id)}
              >
                履歴で開く →
              </button>
              {awaitingDuplicateConfirm ? (
                <div className="quest-duplicate-confirm" role="group" aria-label="重複取り込みの確認">
                  <button
                    type="button"
                    className="danger-button quest-import-btn"
                    onClick={() => handleImportNow(candidate, existingWalk, cardKey)}
                  >
                    二重計上を承知で追加
                  </button>
                  <button
                    type="button"
                    className="inline-reset-link"
                    onClick={() => setDuplicateConfirmKey(null)}
                  >
                    キャンセル
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={() => handleImportNow(candidate, existingWalk, cardKey)}
                >
                  別のおさんぽとして再取り込み
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                className="primary-button quest-import-btn"
                onClick={() => handleImportNow(candidate, null, cardKey)}
              >
                取り込んでおさんぽ追加
              </button>
              {primaryWalk && (
                <button
                  type="button"
                  className="secondary-button quest-import-btn"
                  onClick={() => handleExplicitAttach(candidate)}
                >
                  表示中のおさんぽに紐づけ
                </button>
              )}
              <button
                type="button"
                className="inline-reset-link"
                onClick={() => handleExplicitDraft(candidate)}
              >
                追加フォームへ下書き
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  const copyCommandAttrs = {
    command: "--copy",
    commandfor: summaryCodeId,
  } as Record<string, string>;

  const unimportedSameOrigin = useMemo(
    () =>
      sameOriginCandidates.filter(
        (c) =>
          !importedSessionIds.has(c.handoff.sessionId) &&
          !findExistingWalkBySessionId(allWalks, c.handoff.sessionId)
      ),
    [sameOriginCandidates, importedSessionIds, allWalks]
  );

  const importedSameOrigin = useMemo(
    () =>
      sameOriginCandidates.filter(
        (c) =>
          importedSessionIds.has(c.handoff.sessionId) ||
          Boolean(findExistingWalkBySessionId(allWalks, c.handoff.sessionId))
      ),
    [sameOriginCandidates, importedSessionIds, allWalks]
  );

  return (
    <div className="sync-stack">
      <section
        className="panel-card quests-sync-panel"
        aria-label="Sanpo Quests 取り込み"
      >
        <div className="section-header">
          <div>
            <h2 className="section-title">
              <span aria-hidden="true">🧭</span>
              <span>Sanpo Quests から取り込む</span>
            </h2>
            <p className="panel-subtitle">
              同じブラウザ内の Quests 結果や、コピーした JSON・散歩メモを取り込めます。
            </p>
          </div>
          <button
            type="button"
            className="secondary-button compact-btn"
            onClick={handleRescan}
          >
            再読み込み
          </button>
        </div>

        {/* Import completion feedback banner */}
        {importFeedback && (
          <div
            className="import-feedback-banner"
            role="status"
            aria-live="polite"
          >
            <div className="import-feedback-body">
              <div className="import-feedback-head">
                <strong>
                  <span aria-hidden="true">🎉 </span>
                  {importFeedback.importedCount > 1
                    ? `${importFeedback.importedCount} 件をおさんぽ履歴に追加しました`
                    : `「${importFeedback.walkTitle}」をおさんぽ履歴に追加しました`}
                </strong>
                {importFeedback.wasDuplicate && (
                  <span className="walk-review-badge">再取り込み</span>
                )}
              </div>
              <div className="import-feedback-meta">
                <span>{importFeedback.date}</span>
                <span>{importFeedback.distanceKm} km</span>
                <span>{importFeedback.totalScore} pt</span>
                <strong>
                  浮いた交通費目安 {importFeedback.estimatedSavedFareYen.toLocaleString()}円
                </strong>
              </div>
              <p className="import-feedback-guide">
                ご褒美収支に反映済みです。運賃や補給・ご褒美の実費はあとから編集できます。
              </p>
              <div className="import-feedback-actions">
                <button
                  type="button"
                  className="primary-button quest-import-btn"
                  onClick={() =>
                    onFocusWalk(importFeedback.walkId, { openEditor: true })
                  }
                >
                  金額を編集する →
                </button>
                <button
                  type="button"
                  className="secondary-button quest-import-btn"
                  onClick={onFocusRewards}
                >
                  ご褒美を見る →
                </button>
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={onDismissImportFeedback}
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Currently linked quest preview */}
        {primaryWalk?.questHandoff && (
          <div className="linked-quest-banner">
            <div>
              <strong>
                <span aria-hidden="true">✅ </span>
                表示中のおさんぽと連携中（{primaryWalk.questHandoff.totalScore}pt）
              </strong>
            </div>
            <button
              type="button"
              className="inline-reset-link"
              onClick={() => onDetachFromWalk(primaryWalk.id)}
            >
              解除
            </button>
          </div>
        )}

        <div className="quests-options-bar">
          <div className="quests-rate-summary">
            <span>
              🚃 想定運賃の自動計算：<strong>{farePerKmYen} 円/km</strong>
            </span>
            <button
              type="button"
              className="inline-reset-link"
              onClick={onOpenSettings}
            >
              設定で変更
            </button>
          </div>

          <label htmlFor={includeGeoId} className="quest-option-check">
            <input
              id={includeGeoId}
              type="checkbox"
              checked={includeDistanceAndTrack}
              onChange={(e) => setIncludeDistanceAndTrack(e.target.checked)}
            />
            <span>既存のおさんぽへ紐づける際、距離・想定運賃・経路も反映する</span>
          </label>
        </div>

        {/* Same-origin localStorage candidates: separate unimported vs already imported */}
        <div className="quests-subsection">
          <h3 className="quick-pick-subheading">
            <span aria-hidden="true">🔗</span>
            <span>
              見つかった Quests 結果（{sameOriginCandidates.length} 件）
            </span>
          </h3>
          {sameOriginCandidates.length === 0 ? (
            <p className="quests-empty-note">
              自動検出された Quests 結果はまだありません。Sanpo Quests で終了するか、下の JSON・散歩メモ貼り付けから取り込んでください。
            </p>
          ) : (
            <>
              {unimportedSameOrigin.length > 0 ? (
                <ul className="quest-candidate-list">
                  {unimportedSameOrigin.map((c) => renderCandidateCard(c, "ls"))}
                </ul>
              ) : (
                <p className="quests-all-imported-note" role="status">
                  <span aria-hidden="true">✅ </span>
                  見つかった Quests 結果（{importedSameOrigin.length} 件）はすべて取り込み済みです。
                </p>
              )}

              {importedSameOrigin.length > 0 && (
                <details className="quests-imported-details">
                  <summary>
                    取り込み済みの Quests 結果を見る（{importedSameOrigin.length} 件）
                  </summary>
                  <ul
                    className="quest-candidate-list"
                    style={{ marginBlockStart: 8 }}
                  >
                    {importedSameOrigin.map((c) => renderCandidateCard(c, "ls"))}
                  </ul>
                </details>
              )}
            </>
          )}
        </div>

        {/* Fallback: JSON / text paste & file import */}
        <details
          className="quests-fallback-details"
          open={manualDetailsOpen}
          onToggle={(e) => setManualDetailsOpen(e.currentTarget.open)}
        >
          <summary>JSON / 散歩メモ貼り付け・ファイル読込</summary>
          <div className="quests-fallback-body">
            <div className="quests-file-row">
              <label htmlFor={pasteInputId} className="quick-pick-memo-label">
                エクスポート JSON またはコピーした散歩メモを貼り付け
              </label>
              <label
                htmlFor={fileInputId}
                className="secondary-button quests-file-btn"
              >
                ファイルを選ぶ
                <input
                  ref={fileInputRef}
                  id={fileInputId}
                  type="file"
                  accept=".json,application/json,text/plain"
                  onChange={handleFileChange}
                  className="sr-only-input"
                />
              </label>
            </div>
            <textarea
              id={pasteInputId}
              rows={4}
              className="quests-paste-textarea"
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                setParseError("");
              }}
              placeholder='{"id":"...","totalScore":120,"rules":[...]} または 【Sanpo Quests 散歩メモ】...'
            />
            <div className="quests-paste-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={handleParseManualInput}
              >
                内容を読み取る
              </button>
              {pasteText && (
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={() => {
                    setPasteText("");
                    setParsedCandidates([]);
                    setParseError("");
                  }}
                >
                  クリア
                </button>
              )}
            </div>
            {parseError && (
              <p className="quick-pick-error" role="alert">
                {parseError}
              </p>
            )}
            {parsedCandidates.length > 0 && (
              <div className="quests-parsed-results">
                {parsedCandidates.length > 1 && (
                  <div className="quests-batch-row">
                    <span className="quests-batch-label">
                      読み取り結果：{parsedCandidates.length} 件
                    </span>
                    {(() => {
                      const unimported = parsedCandidates.filter(
                        (c) =>
                          !importedSessionIds.has(c.handoff.sessionId) &&
                          !findExistingWalkBySessionId(
                            allWalks,
                            c.handoff.sessionId
                          )
                      );
                      if (unimported.length < 2) return null;
                      return (
                        <button
                          type="button"
                          className="primary-button quest-import-btn"
                          onClick={() => onImportBatch(unimported)}
                        >
                          未取り込み {unimported.length} 件をまとめて取り込む
                        </button>
                      );
                    })()}
                  </div>
                )}
                <ul className="quest-candidate-list">
                  {parsedCandidates.map((c) => renderCandidateCard(c, "manual"))}
                </ul>
              </div>
            )}
          </div>
        </details>

        {syncNotice && (
          <p
            className="quick-pick-status"
            role="status"
            aria-live="polite"
            style={{ marginBlockStart: 10 }}
          >
            {syncNotice}
          </p>
        )}
      </section>

      {/* Walk-end Combined Summary Copy as its own clear card */}
      <section
        className="panel-card summary-copy-card"
        aria-label="振り返りサマリーコピー"
      >
        <div className="summary-copy-header">
          <div>
            <h2 className="section-title">
              <span aria-hidden="true">📋</span>
              <span>振り返りサマリー（日記・note用）</span>
            </h2>
            <p className="panel-subtitle">
              浮いた交通費・補給別枠・ご褒美換算
              {activeQuestHandoff ? " ＋ Quests 結果" : ""}
              をまとめてコピーできます。
            </p>
          </div>

          <span className="copy-control">
            <button
              type="button"
              className="primary-button copy-summary-button"
              {...copyCommandAttrs}
            >
              <span className="copy-icon-default" aria-hidden="true">
                📋
              </span>
              <span className="copy-icon-done" aria-hidden="true">
                ✅
              </span>
              <span>コピーする</span>
            </button>
            <span className="copy-tip" role="status" />
          </span>
        </div>

        <pre className="summary-preview-pre" tabIndex={0}>
          <code id={summaryCodeId}>{combinedSummaryText}</code>
        </pre>
      </section>
    </div>
  );
}
