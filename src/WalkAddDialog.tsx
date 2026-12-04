import React, { useEffect, useId, useRef } from "react";
import { useDialogLightDismissFallback } from "./dialogUtils";
import { QuestHandoff, TrackPoint } from "./types";

export interface WalkAddDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  title: string;
  onTitleChange: (val: string) => void;
  distanceKm: number;
  onDistanceChange: (val: number) => void;
  plannedFareYen: number;
  isPlannedFareManual: boolean;
  draftEstimatedFareYen: number;
  farePerKmYen: number;
  onPlannedFareChange: (val: number) => void;
  onResetPlannedFareEstimate: () => void;
  actualFareYen: number;
  onActualFareChange: (val: number) => void;
  sustenanceCostYen: number;
  onSustenanceCostChange: (val: number) => void;
  rewardSpentYen: number;
  onRewardSpentChange: (val: number) => void;
  steps: number;
  isStepsManual: boolean;
  onStepsChange: (val: number) => void;
  onResetStepsEstimate: () => void;
  durationMinutes: number;
  onDurationChange: (val: number) => void;
  detourCount: number;
  onDetourCountChange: (val: number) => void;
  draftSavedFareYen: number;
  draftTrackPoints: TrackPoint[];
  draftQuestHandoff: QuestHandoff | null;
}

export function WalkAddDialog({
  open,
  onClose,
  onSubmit,
  title,
  onTitleChange,
  distanceKm,
  onDistanceChange,
  plannedFareYen,
  isPlannedFareManual,
  draftEstimatedFareYen,
  farePerKmYen,
  onPlannedFareChange,
  onResetPlannedFareEstimate,
  actualFareYen,
  onActualFareChange,
  sustenanceCostYen,
  onSustenanceCostChange,
  rewardSpentYen,
  onRewardSpentChange,
  steps,
  isStepsManual,
  onStepsChange,
  onResetStepsEstimate,
  durationMinutes,
  onDurationChange,
  detourCount,
  onDetourCountChange,
  draftSavedFareYen,
  draftTrackPoints,
  draftQuestHandoff,
}: WalkAddDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const titleId = useId();
  const distanceId = useId();
  const actualFareId = useId();
  const sustenanceId = useId();
  const rewardSpentId = useId();
  const plannedFareId = useId();
  const stepsId = useId();
  const durationId = useId();
  const detourId = useId();

  useDialogLightDismissFallback(dialogRef);

  useEffect(() => {
    titleInputRef.current?.setAttribute("autofocus", "");
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    onClose();
  };

  const draftRemainingYen =
    draftSavedFareYen - Math.max(0, Number(rewardSpentYen) || 0);

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog"
      aria-labelledby={headingId}
      onClose={handleClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="sheet-header">
        <h1 id={headingId} className="sheet-title">
          <span aria-hidden="true">✍️</span>
          <span>おさんぽを追加</span>
        </h1>
        <button
          type="button"
          className="sheet-close-btn"
          onClick={() => dialogRef.current?.close()}
          aria-label="閉じる"
        >
          ✕
        </button>
      </div>

      <form onSubmit={onSubmit} className="sheet-body">
        {(draftTrackPoints.length >= 2 || draftQuestHandoff) && (
          <div className="sheet-context-chips">
            {draftTrackPoints.length >= 2 && (
              <span className="sheet-context-chip">
                🗺️ 地図経路 {draftTrackPoints.length}点（{distanceKm}km）をセット済み
              </span>
            )}
            {draftQuestHandoff && (
              <span className="sheet-context-chip">
                🧭 Sanpo Quests {draftQuestHandoff.totalScore}pt をセット済み
              </span>
            )}
          </div>
        )}

        {/* Live Calculation Preview */}
        <div className="sheet-preview-strip" aria-live="polite">
          <div className="sheet-preview-item">
            <span className="sheet-preview-label">浮いた交通費</span>
            <strong className="sheet-preview-val is-fare">
              {draftSavedFareYen.toLocaleString()}円
            </strong>
          </div>
          <span className="sheet-preview-op" aria-hidden="true">
            −
          </span>
          <div className="sheet-preview-item">
            <span className="sheet-preview-label">ご褒美支出</span>
            <strong className="sheet-preview-val">
              {(Number(rewardSpentYen) || 0).toLocaleString()}円
            </strong>
          </div>
          <span className="sheet-preview-op" aria-hidden="true">
            ＝
          </span>
          <div className="sheet-preview-item">
            <span className="sheet-preview-label">使えるご褒美</span>
            <strong className="sheet-preview-val is-reward">
              {draftRemainingYen.toLocaleString()}円
            </strong>
          </div>
        </div>

        {/* Essential Fields */}
        <div className="sheet-fields">
          <div className="sheet-field">
            <label htmlFor={titleId} className="sheet-label">
              タイトル
            </label>
            <input
              ref={titleInputRef}
              id={titleId}
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="例：週末ウォーク"
            />
          </div>

          <div className="sheet-field-row">
            <div className="sheet-field">
              <label htmlFor={distanceId} className="sheet-label">
                距離（km）
              </label>
              <input
                id={distanceId}
                type="number"
                inputMode="decimal"
                step="0.1"
                min={0}
                value={distanceKm}
                onChange={(e) => onDistanceChange(Number(e.target.value))}
              />
            </div>

            <div className="sheet-field">
              <label htmlFor={actualFareId} className="sheet-label">
                実支払運賃（円）
              </label>
              <input
                id={actualFareId}
                type="number"
                inputMode="numeric"
                min={0}
                value={actualFareYen}
                onChange={(e) => onActualFareChange(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="sheet-field-row">
            <div className="sheet-field">
              <label htmlFor={sustenanceId} className="sheet-label">
                💧 補給（別枠・円）
              </label>
              <input
                id={sustenanceId}
                type="number"
                inputMode="numeric"
                min={0}
                value={sustenanceCostYen}
                onChange={(e) => onSustenanceCostChange(Number(e.target.value))}
              />
            </div>

            <div className="sheet-field">
              <label htmlFor={rewardSpentId} className="sheet-label">
                🍰 ご褒美支出（円）
              </label>
              <input
                id={rewardSpentId}
                type="number"
                inputMode="numeric"
                min={0}
                value={rewardSpentYen}
                onChange={(e) => onRewardSpentChange(Number(e.target.value))}
              />
            </div>
          </div>
        </div>

        <p className="sheet-auto-note">
          想定運賃（{plannedFareYen.toLocaleString()}円 / 単価 {farePerKmYen}円/km）と歩数（
          {steps.toLocaleString()}歩）は距離から自動計算されます。
        </p>

        {/* Secondary Details */}
        <details className="sheet-details">
          <summary>詳細を調整する（想定運賃・歩数・時間・寄り道）</summary>
          <div className="sheet-details-body">
            <div className="sheet-field">
              <div className="sheet-label-row">
                <label htmlFor={plannedFareId} className="sheet-label">
                  想定運賃（円）
                </label>
                {isPlannedFareManual ? (
                  <button
                    type="button"
                    className="inline-reset-link"
                    onClick={onResetPlannedFareEstimate}
                  >
                    自動計算に戻す（{draftEstimatedFareYen.toLocaleString()}円）
                  </button>
                ) : (
                  <span className="auto-draft-tag">自動計算中</span>
                )}
              </div>
              <input
                id={plannedFareId}
                type="number"
                inputMode="numeric"
                min={0}
                value={plannedFareYen}
                onChange={(e) => onPlannedFareChange(Number(e.target.value))}
              />
            </div>

            <div className="sheet-field">
              <div className="sheet-label-row">
                <label htmlFor={stepsId} className="sheet-label">
                  歩数（歩）
                </label>
                {isStepsManual ? (
                  <button
                    type="button"
                    className="inline-reset-link"
                    onClick={onResetStepsEstimate}
                  >
                    目安に戻す
                  </button>
                ) : (
                  <span className="auto-draft-tag">1km ≈ 1,400歩</span>
                )}
              </div>
              <input
                id={stepsId}
                type="number"
                inputMode="numeric"
                min={0}
                step={100}
                value={steps}
                onChange={(e) => onStepsChange(Number(e.target.value))}
              />
            </div>

            <div className="sheet-field-row">
              <div className="sheet-field">
                <label htmlFor={durationId} className="sheet-label">
                  時間（分）
                </label>
                <input
                  id={durationId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={durationMinutes}
                  onChange={(e) => onDurationChange(Number(e.target.value))}
                />
              </div>

              <div className="sheet-field">
                <label htmlFor={detourId} className="sheet-label">
                  寄り道・発見数
                </label>
                <input
                  id={detourId}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={detourCount}
                  onChange={(e) => onDetourCountChange(Number(e.target.value))}
                />
              </div>
            </div>
          </div>
        </details>

        <div className="sheet-actions">
          <button
            type="button"
            className="secondary-button"
            onClick={() => dialogRef.current?.close()}
          >
            キャンセル
          </button>
          <button type="submit" className="primary-button sheet-submit-btn">
            この内容で追加
          </button>
        </div>
      </form>
    </dialog>
  );
}
