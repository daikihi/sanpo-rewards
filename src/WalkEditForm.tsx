import React, { useId, useState } from "react";
import { estimateFareFromKm, estimateStepsFromKm } from "./calculator";
import { WalkInput } from "./types";

export interface WalkEditPatch {
  title: string;
  memo: string;
  plannedFareYen: number;
  actualFareYen: number;
  sustenanceCostYen: number;
  rewardSpentYen: number;
  distanceKm: number;
  steps: number;
  durationMinutes: number;
  detourCount: number;
  needsCostReview: boolean;
}

interface WalkEditFormProps {
  walk: WalkInput;
  farePerKmYen: number;
  panelId: string;
  onSave: (walkId: string, patch: WalkEditPatch) => void;
  onQuickConfirmEstimate: (walkId: string) => void;
  onCancel: () => void;
}

function parseNonNegNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

export function WalkEditForm({
  walk,
  farePerKmYen,
  panelId,
  onSave,
  onQuickConfirmEstimate,
  onCancel,
}: WalkEditFormProps) {
  const headingId = useId();
  const titleId = useId();
  const memoId = useId();
  const plannedFareId = useId();
  const plannedFareHintId = useId();
  const actualFareId = useId();
  const sustenanceId = useId();
  const sustenanceHintId = useId();
  const rewardSpentId = useId();
  const rewardHintId = useId();
  const distanceId = useId();
  const durationId = useId();
  const detourId = useId();
  const errorSummaryId = useId();

  const initialEstimatedFare = estimateFareFromKm(walk.distanceKm, farePerKmYen);

  const [title, setTitle] = useState(walk.title);
  const [memo, setMemo] = useState(walk.memo ?? walk.questHandoff?.memo ?? "");
  const [distanceText, setDistanceText] = useState(String(walk.distanceKm));
  const [plannedFareText, setPlannedFareText] = useState(
    String(walk.needsCostReview ? initialEstimatedFare : walk.plannedFareYen)
  );
  const [isPlannedFareManual, setIsPlannedFareManual] = useState(
    () => !walk.needsCostReview && walk.plannedFareYen !== initialEstimatedFare
  );
  const [actualFareText, setActualFareText] = useState(
    String(walk.actualFareYen)
  );
  const [sustenanceText, setSustenanceText] = useState(
    String(walk.sustenanceCostYen)
  );
  const [rewardSpentText, setRewardSpentText] = useState(
    String(walk.rewardSpentYen)
  );
  const [durationText, setDurationText] = useState(
    String(walk.durationMinutes)
  );
  const [detourText, setDetourText] = useState(String(walk.detourCount));
  const [validationError, setValidationError] = useState("");

  const parsedDistance = parseNonNegNumber(distanceText) ?? walk.distanceKm;
  const estimatedFareYen = estimateFareFromKm(parsedDistance, farePerKmYen);
  const effectivePlannedFareText = isPlannedFareManual
    ? plannedFareText
    : String(estimatedFareYen);

  const previewPlanned = parseNonNegNumber(effectivePlannedFareText) ?? 0;
  const previewActual = parseNonNegNumber(actualFareText) ?? 0;
  const previewSustenance = parseNonNegNumber(sustenanceText) ?? 0;
  const previewRewardSpent = parseNonNegNumber(rewardSpentText) ?? 0;
  const previewSaved = Math.max(0, Math.round(previewPlanned - previewActual));
  const previewRemaining = previewSaved - Math.round(previewRewardSpent);

  const warpCount = walk.questHandoff?.warpSegmentCount ?? 0;

  const handleDistanceChange = (nextText: string) => {
    setDistanceText(nextText);
    setValidationError("");
    if (!isPlannedFareManual) {
      const nextDist = parseNonNegNumber(nextText);
      if (nextDist !== null) {
        setPlannedFareText(String(estimateFareFromKm(nextDist, farePerKmYen)));
      }
    }
  };

  const handlePlannedFareChange = (nextText: string) => {
    setPlannedFareText(nextText);
    setIsPlannedFareManual(true);
    setValidationError("");
  };

  const handleResetPlannedFareAuto = () => {
    setPlannedFareText(String(estimatedFareYen));
    setIsPlannedFareManual(false);
    setValidationError("");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const planned = parseNonNegNumber(effectivePlannedFareText);
    const actual = parseNonNegNumber(actualFareText);
    const sustenance = parseNonNegNumber(sustenanceText);
    const rewardSpent = parseNonNegNumber(rewardSpentText);
    const distance = parseNonNegNumber(distanceText);
    const duration = parseNonNegNumber(durationText);
    const detour = parseNonNegNumber(detourText);

    if (
      planned === null ||
      actual === null ||
      sustenance === null ||
      rewardSpent === null ||
      distance === null ||
      duration === null ||
      detour === null
    ) {
      setValidationError(
        "金額・距離・時間・寄り道数は 0 以上の数値で入力してください。"
      );
      return;
    }

    setValidationError("");
    const distanceChanged = Math.abs(distance - walk.distanceKm) > 1e-6;
    const nextSteps = distanceChanged
      ? estimateStepsFromKm(distance)
      : walk.steps;

    onSave(walk.id, {
      title: title.trim() || "名称未設定ウォーク",
      memo: memo.trim(),
      plannedFareYen: Math.round(planned),
      actualFareYen: Math.round(actual),
      sustenanceCostYen: Math.round(sustenance),
      rewardSpentYen: Math.round(rewardSpent),
      distanceKm: distance,
      steps: nextSteps,
      durationMinutes: Math.round(duration),
      detourCount: Math.floor(detour),
      needsCostReview: false,
    });
  };

  return (
    <div id={panelId} className="walk-edit-panel">
      <div className="walk-edit-header">
        <h3 id={headingId} className="walk-edit-title">
          <span aria-hidden="true">✏️</span>
          <span>金額・内訳をあとから編集</span>
        </h3>
        {walk.needsCostReview && (
          <span className="walk-review-badge">
            金額は目安・確認して確定できます
          </span>
        )}
      </div>

      <form
        className="walk-edit-form"
        aria-labelledby={headingId}
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="walk-edit-grid">
          <div className="walk-edit-field walk-edit-field--wide">
            <label htmlFor={titleId} className="walk-field-label">
              タイトル
            </label>
            <input
              id={titleId}
              name="title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              enterKeyHint="next"
            />
          </div>

          <div className="walk-edit-field">
            <label htmlFor={distanceId} className="walk-field-label">
              距離（km）
            </label>
            <input
              id={distanceId}
              name="distanceKm"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.1"
              value={distanceText}
              onChange={(e) => handleDistanceChange(e.target.value)}
              enterKeyHint="next"
            />
          </div>

          <div className="walk-edit-field">
            <div className="walk-field-label walk-field-label--with-action">
              <label htmlFor={plannedFareId}>想定運賃（円）</label>
              {isPlannedFareManual ? (
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={handleResetPlannedFareAuto}
                >
                  自動計算に戻す（{estimatedFareYen.toLocaleString()}円）
                </button>
              ) : (
                <span className="auto-draft-tag">距離から自動計算</span>
              )}
            </div>
            <input
              id={plannedFareId}
              name="plannedFareYen"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={effectivePlannedFareText}
              aria-describedby={plannedFareHintId}
              onChange={(e) => handlePlannedFareChange(e.target.value)}
              enterKeyHint="next"
            />
            <span id={plannedFareHintId} className="walk-edit-hint">
              {parsedDistance} km × {farePerKmYen} 円/km ={" "}
              {estimatedFareYen.toLocaleString()} 円（手入力で上書きも可）
            </span>
          </div>

          <div className="walk-edit-field">
            <label htmlFor={actualFareId} className="walk-field-label">
              実支払運賃（円）
              {warpCount > 0 && (
                <span className="walk-inline-hint">
                  （電車移動区間 {warpCount} 件あり）
                </span>
              )}
            </label>
            <input
              id={actualFareId}
              name="actualFareYen"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={actualFareText}
              onChange={(e) => {
                setActualFareText(e.target.value);
                setValidationError("");
              }}
              enterKeyHint="next"
            />
          </div>

          <div className="walk-edit-field">
            <label htmlFor={sustenanceId} className="walk-field-label">
              補給コスト（円・別枠）
            </label>
            <input
              id={sustenanceId}
              name="sustenanceCostYen"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={sustenanceText}
              aria-describedby={sustenanceHintId}
              onChange={(e) => {
                setSustenanceText(e.target.value);
                setValidationError("");
              }}
              enterKeyHint="next"
            />
            <span id={sustenanceHintId} className="walk-edit-hint">
              水分・飴・グミ等（ご褒美枠から差し引きません）
            </span>
          </div>

          <div className="walk-edit-field">
            <label htmlFor={rewardSpentId} className="walk-field-label">
              ご褒美支出（円）
            </label>
            <input
              id={rewardSpentId}
              name="rewardSpentYen"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={rewardSpentText}
              aria-describedby={rewardHintId}
              onChange={(e) => {
                setRewardSpentText(e.target.value);
                setValidationError("");
              }}
              enterKeyHint="next"
            />
            <span id={rewardHintId} className="walk-edit-hint">
              カフェ・パン等（ご褒美残余枠＆換算カードへ即反映）
            </span>
          </div>

          <div className="walk-edit-field">
            <label htmlFor={durationId} className="walk-field-label">
              時間（分）
            </label>
            <input
              id={durationId}
              name="durationMinutes"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={durationText}
              onChange={(e) => {
                setDurationText(e.target.value);
                setValidationError("");
              }}
              enterKeyHint="next"
            />
          </div>

          <div className="walk-edit-field">
            <label htmlFor={detourId} className="walk-field-label">
              寄り道・発見数
            </label>
            <input
              id={detourId}
              name="detourCount"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={detourText}
              onChange={(e) => {
                setDetourText(e.target.value);
                setValidationError("");
              }}
              enterKeyHint="next"
            />
          </div>

          <div className="walk-edit-field walk-edit-field--wide">
            <label htmlFor={memoId} className="walk-field-label">
              メモ（お店・感想など）
            </label>
            <textarea
              id={memoId}
              name="memo"
              rows={2}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="例：駅前のパン屋でクリームパン購入、途中の神社が良かった"
            />
          </div>
        </div>

        <div className="walk-edit-preview" aria-live="polite">
          <span>
            浮いた交通費：<strong>{previewSaved.toLocaleString()} 円</strong>
          </span>
          <span>
            ご褒美残余枠：<strong>{previewRemaining.toLocaleString()} 円</strong>
          </span>
          <span>
            補給（別枠）：
            <strong>{Math.round(previewSustenance).toLocaleString()} 円</strong>
          </span>
        </div>

        {validationError && (
          <p id={errorSummaryId} className="quick-pick-error" role="alert">
            {validationError}
          </p>
        )}

        <div className="walk-edit-actions">
          <button type="submit" className="primary-button">
            金額を確定して反映
          </button>
          {walk.needsCostReview && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => onQuickConfirmEstimate(walk.id)}
            >
              目安のままで確定
            </button>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={onCancel}
          >
            閉じる
          </button>
        </div>
      </form>
    </div>
  );
}
