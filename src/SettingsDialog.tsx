import { useEffect, useId, useRef } from "react";
import { useDialogLightDismissFallback } from "./dialogUtils";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  farePerKmYen: number;
  onFarePerKmChange: (nextRate: number) => void;
  isSampleMode: boolean;
  myWalksCount: number;
  onEnterSampleMode: () => void;
  onExitSampleMode: () => void;
}

export function SettingsDialog({
  open,
  onClose,
  farePerKmYen,
  onFarePerKmChange,
  isSampleMode,
  myWalksCount,
  onEnterSampleMode,
  onExitSampleMode,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const rateInputRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const rateId = useId();

  useDialogLightDismissFallback(dialogRef);

  useEffect(() => {
    rateInputRef.current?.setAttribute("autofocus", "");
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

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog sheet-dialog--compact"
      aria-labelledby={headingId}
      onClose={handleClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="sheet-header">
        <h1 id={headingId} className="sheet-title">
          <span aria-hidden="true">⚙️</span>
          <span>設定・データについて</span>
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

      <div className="sheet-body">
        <section className="settings-group">
          <label htmlFor={rateId} className="sheet-label">
            🚃 1kmあたりの想定運賃単価
          </label>
          <div className="settings-rate-row">
            <input
              ref={rateInputRef}
              id={rateId}
              type="number"
              inputMode="numeric"
              min={1}
              max={2000}
              step={5}
              value={farePerKmYen}
              onChange={(e) => onFarePerKmChange(Number(e.target.value))}
              className="settings-rate-input"
            />
            <span className="settings-rate-unit">円 / km</span>
          </div>
          <p className="settings-help">
            距離から想定運賃を自動計算するときの基準です。変更すると、金額が「目安」のままの記録にも反映されます。
          </p>
        </section>

        <section className="settings-group">
          <div className="sheet-label">👀 サンプルデータで試す</div>
          <p className="settings-help">
            自分のおさんぽ履歴（現在 {myWalksCount} 件）に影響を与えずに、画面の動きやグラフを試せます。
          </p>
          {isSampleMode ? (
            <button
              type="button"
              className="primary-button settings-full-btn"
              onClick={() => {
                onExitSampleMode();
                dialogRef.current?.close();
              }}
            >
              自分のおさんぽに戻る（{myWalksCount}件）
            </button>
          ) : (
            <button
              type="button"
              className="secondary-button settings-full-btn"
              onClick={() => {
                onEnterSampleMode();
                dialogRef.current?.close();
              }}
            >
              サンプルデータを表示する
            </button>
          )}
        </section>

        <section className="settings-group settings-group--privacy">
          <div className="sheet-label">🔒 プライバシーと保存先</div>
          <p className="settings-help">
            記録はこの端末のブラウザ内（<code>localStorage</code>）だけに保存されます。外部サーバーへデータが送信されることはありません。
          </p>
        </section>

        <div className="sheet-actions">
          <button
            type="button"
            className="primary-button sheet-submit-btn"
            onClick={() => dialogRef.current?.close()}
          >
            完了
          </button>
        </div>
      </div>
    </dialog>
  );
}
