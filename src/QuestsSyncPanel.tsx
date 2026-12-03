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

interface QuestsSyncPanelProps {
  mode: "single" | "cumulative";
  targetWalks: WalkInput[];
  primaryWalk: WalkInput | null;
  allWalks: WalkInput[];
  rules: RewardRule[];
  summary: WalkSummary;
  farePerKmYen: number;
  draftQuestHandoff: QuestHandoff | null;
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
  draftQuestHandoff,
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
    setSyncNotice(
      found.length > 0
        ? `同一オリジンの sanpo-quests データを ${found.length} 件検出しました（取り込みボタンを押すまで反映されません）。`
        : "同一オリジン上に sanpo-quests の保存データは見つかりませんでした。下の JSON / テキスト貼り付けをご利用ください。"
    );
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
      `${res.candidates.length} 件の sanpo-quests セッションを読み取りました${skipNote}。「取り込んでご褒美へ反映」を押すと散歩記録とご褒美換算に即反映されます。`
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
          `ファイル「${file.name}」から ${res.candidates.length} 件のセッションを読み取りました。「取り込んでご褒美へ反映」を押してください。`
        );
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    };
    reader.readAsText(file);
  };

  const handleImportNow = (candidate: QuestImportCandidate) => {
    onImportAsNewWalk(candidate);
  };

  const handleExplicitAttach = (candidate: QuestImportCandidate) => {
    if (!primaryWalk) {
      onImportAsNewWalk(candidate);
      return;
    }
    onAttachToWalk(primaryWalk.id, candidate, includeDistanceAndTrack);
    setSyncNotice(
      `「${primaryWalk.title}」に sanpo-quests 結果（${candidate.handoff.totalScore}pt）を紐づけました。`
    );
  };

  const handleExplicitDraft = (candidate: QuestImportCandidate) => {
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
    const existingWalk = findExistingWalkBySessionId(allWalks, handoff.sessionId);
    const alreadyImported =
      existingWalk !== null || importedSessionIds.has(handoff.sessionId);
    const km =
      formatQuestDistanceKm(handoff.distanceMeters) ??
      (trackPoints.length >= 2 ? calculateTrackDistanceKm(trackPoints) : null);
    const estFareYen =
      km !== null && km > 0 ? estimateFareFromKm(km, farePerKmYen) : 0;

    return (
      <li
        key={`${keyPrefix}-${handoff.sessionId}`}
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
                🚃 浮いた交通費目安 {estFareYen.toLocaleString()}円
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
        </div>
        <div className="quest-candidate-actions">
          <button
            type="button"
            className="primary-button quest-import-btn"
            onClick={() => handleImportNow(candidate)}
          >
            {alreadyImported
              ? "別記録として再取り込み"
              : "取り込んでご褒美へ反映"}
          </button>
          {primaryWalk && (
            <button
              type="button"
              className="secondary-button quest-import-btn"
              onClick={() => handleExplicitAttach(candidate)}
            >
              選択中の記録に紐づけ
            </button>
          )}
          <button
            type="button"
            className="inline-reset-link"
            onClick={() => handleExplicitDraft(candidate)}
          >
            フォーム下書きへ
          </button>
        </div>
      </li>
    );
  };

  const copyCommandAttrs = {
    command: "--copy",
    commandfor: summaryCodeId,
  } as Record<string, string>;

  return (
    <section
      className="panel-card quests-sync-panel"
      aria-label="Sanpo Quests 連携と振り返りサマリーコピー"
    >
      <div className="section-header">
        <div>
          <h2 className="section-title">
            <span aria-hidden="true">🧭</span>
            <span>Sanpo Quests 連携 ＆ 散歩終了サマリー</span>
          </h2>
          <p className="chart-subtitle">
            同一オリジンの <code>sanpo-quests</code> 記録やエクスポート JSON / 散歩メモを明示的に取り込み、ご褒美収支と合わせた振り返りをワンタップでコピーできます。
          </p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={handleRescan}
        >
          同一オリジンを再スキャン
        </button>
      </div>

      {/* Currently linked quest preview */}
      {primaryWalk?.questHandoff && (
        <div className="linked-quest-banner">
          <div>
            <strong>
              <span aria-hidden="true">✅ </span>
              「{primaryWalk.title}」に連携中：{primaryWalk.questHandoff.totalScore}pt
            </strong>
            <span className="linked-quest-sub">
              （ルール {primaryWalk.questHandoff.ruleSummaries.length}件・取込方法:{" "}
              {primaryWalk.questHandoff.importMethod}）
            </span>
          </div>
          <button
            type="button"
            className="inline-reset-link"
            onClick={() => onDetachFromWalk(primaryWalk.id)}
          >
            連携を解除
          </button>
        </div>
      )}

      <label htmlFor={includeGeoId} className="quest-option-check">
        <input
          id={includeGeoId}
          type="checkbox"
          checked={includeDistanceAndTrack}
          onChange={(e) => setIncludeDistanceAndTrack(e.target.checked)}
        />
        <span>
          クエスト記録に距離・移動経路が含まれる場合、距離や地図経路もあわせて反映する
        </span>
      </label>

      {/* Same-origin localStorage candidates */}
      <div className="quests-subsection">
        <h3 className="quick-pick-subheading">
          <span aria-hidden="true">🔗</span>
          <span>
            同一オリジン（<code>localStorage</code>）の sanpo-quests 記録（
            {sameOriginCandidates.length} 件）
          </span>
        </h3>
        {sameOriginCandidates.length === 0 ? (
          <p className="quests-empty-note">
            同一オリジン（例：<code>daikihi.github.io</code>）で{" "}
            <code>sanpo-quests</code> を利用した記録はまだ見つかっていません。下の
            JSON / テキスト貼り付けやファイル読込からも連携できます。
          </p>
        ) : (
          <ul className="quest-candidate-list">
            {sameOriginCandidates.map((c) => renderCandidateCard(c, "ls"))}
          </ul>
        )}
      </div>

      {/* Fallback: JSON / text paste & file import */}
      <details className="quests-fallback-details">
        <summary>
          JSON / 散歩メモテキスト貼り付け・ファイル読込（別オリジン・別端末用）
        </summary>
        <div className="quests-fallback-body">
          <div className="quests-file-row">
            <label htmlFor={pasteInputId} className="quick-pick-memo-label">
              sanpo-quests のエクスポート JSON またはコピーした散歩メモを貼り付け
            </label>
            <label htmlFor={fileInputId} className="secondary-button quests-file-btn">
              JSON ファイルを選ぶ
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
                入力をクリア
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
        <p className="quick-pick-status" role="status" aria-live="polite" style={{ marginBlockStart: 10 }}>
          {syncNotice}
        </p>
      )}

      {/* 5.4 Walk-end Combined Summary Copy */}
      <div className="summary-copy-block">
        <div className="summary-copy-header">
          <div>
            <h3 className="quick-pick-subheading" style={{ marginBlockEnd: 2 }}>
              <span aria-hidden="true">📋</span>
              <span>散歩終了時の Quests 連携サマリー（note・散歩日記用）</span>
            </h3>
            <p className="chart-subtitle" style={{ margin: 0 }}>
              浮いた交通費・補給別枠・ご褒美換算結果
              {activeQuestHandoff ? " ＋ Quests スコア・ルール結果" : ""}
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
              <span>サマリーをコピー</span>
            </button>
            <span className="copy-tip" role="status" />
          </span>
        </div>

        <pre className="summary-preview-pre" tabIndex={0}>
          <code id={summaryCodeId}>{combinedSummaryText}</code>
        </pre>
      </div>
    </section>
  );
}
