import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  applyExpenseToWalk,
  estimateFareFromKm,
  estimateStepsFromKm,
  evaluateRule,
  summarizeWalks,
} from "./calculator";
import { SAMPLE_WALKS } from "./presets";
import {
  createQuickPickDraft,
  loadActiveTrack,
  loadQuickPicks,
  loadRules,
  loadSettings,
  loadWalks,
  saveActiveTrack,
  saveQuickPicks,
  saveRules,
  saveSettings,
  saveWalks,
} from "./storage";
import {
  AppSettings,
  CURRENT_SCHEMA_VERSION,
  GeoPoint,
  PresetPatternId,
  QuestHandoff,
  QuickPickCategory,
  QuickPickItem,
  RewardRule,
  TrackPoint,
  WalkInput,
} from "./types";
import {
  DRAFT_WALK_TARGET_ID,
  confirmQuickPick,
  getPendingQuickPicks,
} from "./quickPick";
import { QuickPickPanel } from "./QuickPickPanel";
import {
  QuestImportCandidate,
  adaptQuestCandidateToWalk,
  findExistingWalkBySessionId,
  formatQuestDistanceKm,
} from "./questsSync";
import { ImportFeedbackState, QuestsSyncPanel } from "./QuestsSyncPanel";
import { scrollIntoViewAsync } from "./scrollUtils";
import { SettingsDialog } from "./SettingsDialog";
import { WalkAddDialog } from "./WalkAddDialog";
import { WalkChart } from "./WalkChart";
import { WalkEditForm, WalkEditPatch } from "./WalkEditForm";
import { WalkMap } from "./WalkMap";

type AppTab = "rewards" | "walk" | "logs" | "sync";

const PATTERN_LABELS: Record<PresetPatternId, string> = {
  instant: "即席",
  accumulate: "積立",
  distance_linked: "距離",
};

const PATTERN_FULL_LABELS: Record<PresetPatternId, string> = {
  instant: "即席ご褒美",
  accumulate: "ためる・積立",
  distance_linked: "距離連動",
};

const PATTERN_ICONS: Record<PresetPatternId, string> = {
  instant: "🍰",
  accumulate: "🪙",
  distance_linked: "👟",
};

export function App() {
  const [walks, setWalks] = useState<WalkInput[]>(() => loadWalks());
  const [isSampleMode, setIsSampleMode] = useState(false);
  const [sampleWalks, setSampleWalks] = useState<WalkInput[]>(SAMPLE_WALKS);
  const [rules] = useState<RewardRule[]>(() => loadRules());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [quickPicks, setQuickPicks] = useState<QuickPickItem[]>(() =>
    loadQuickPicks()
  );
  const [activeTrack, setActiveTrack] = useState<TrackPoint[]>(() =>
    loadActiveTrack()
  );
  const [currentLocation, setCurrentLocation] = useState<GeoPoint | null>(null);
  const [draftTrackPoints, setDraftTrackPoints] = useState<TrackPoint[]>([]);
  const [draftQuestHandoff, setDraftQuestHandoff] =
    useState<QuestHandoff | null>(null);

  // Navigation & overlay state
  const [activeTab, setActiveTab] = useState<AppTab>("rewards");
  const [logsView, setLogsView] = useState<"list" | "chart">("list");
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSpendOpen, setIsSpendOpen] = useState(false);

  const [quickPickFocusTrigger, setQuickPickFocusTrigger] = useState(0);
  const [importFeedback, setImportFeedback] =
    useState<ImportFeedbackState | null>(null);
  const [highlightedWalkId, setHighlightedWalkId] = useState<string | null>(
    null
  );
  const quickPickSectionRef = useRef<HTMLElement>(null);
  const walkItemRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const scrollRequestIdRef = useRef(0);
  const highlightTimerRef = useRef<number | null>(null);
  const [mode, setMode] = useState<"single" | "cumulative">("single");
  const [selectedWalkId, setSelectedWalkId] = useState<string>(
    () => walks[0]?.id ?? ""
  );
  const [editingWalkId, setEditingWalkId] = useState<string | null>(null);
  const [patternFilter, setPatternFilter] = useState<"all" | PresetPatternId>(
    "all"
  );
  const [pendingDeleteWalk, setPendingDeleteWalk] = useState<WalkInput | null>(
    null
  );
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmDialogTitleId = useId();
  const quickRewardAmountId = useId();

  // Add-walk form state
  const [title, setTitle] = useState("週末ウォーク");
  const [distanceKm, setDistanceKm] = useState(8.5);
  const [plannedFareYen, setPlannedFareYen] = useState(() =>
    estimateFareFromKm(8.5, loadSettings().farePerKmYen)
  );
  const [isPlannedFareManual, setIsPlannedFareManual] = useState(false);
  const [actualFareYen, setActualFareYen] = useState(0);
  const [sustenanceCostYen, setSustenanceCostYen] = useState(180);
  const [rewardSpentYen, setRewardSpentYen] = useState(0);
  const [steps, setSteps] = useState(() => estimateStepsFromKm(8.5));
  const [isStepsManual, setIsStepsManual] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState(110);
  const [detourCount, setDetourCount] = useState(2);

  // Quick reward spend state
  const [liveRewardAmount, setLiveRewardAmount] = useState<string>("500");
  const [liveBalanceMessage, setLiveBalanceMessage] = useState<string>("");

  useEffect(() => {
    saveWalks(walks);
  }, [walks]);

  useEffect(() => {
    saveRules(rules);
  }, [rules]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveQuickPicks(quickPicks);
  }, [quickPicks]);

  useEffect(() => {
    saveActiveTrack(activeTrack);
  }, [activeTrack]);

  useEffect(() => {
    cancelButtonRef.current?.setAttribute("autofocus", "");
  }, []);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (pendingDeleteWalk && dialog && !dialog.open) {
      dialog.showModal();
    }
  }, [pendingDeleteWalk]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const activeWalks = isSampleMode ? sampleWalks : walks;

  const targetWalks = useMemo(() => {
    if (mode === "cumulative") return activeWalks;
    const found = activeWalks.find((w) => w.id === selectedWalkId);
    return found ? [found] : activeWalks.slice(0, 1);
  }, [mode, activeWalks, selectedWalkId]);

  const summary = useMemo(() => summarizeWalks(targetWalks), [targetWalks]);

  const visibleRules = useMemo(() => {
    if (patternFilter === "all") return rules;
    return rules.filter((r) => r.pattern === patternFilter);
  }, [rules, patternFilter]);

  const evaluatedRules = useMemo(
    () => visibleRules.map((rule) => evaluateRule(rule, summary)),
    [visibleRules, summary]
  );

  const moodMessage = useMemo(() => {
    if (activeWalks.length === 0) {
      return { icon: "👟", text: "最初のおさんぽを記録しよう" };
    }
    if (summary.rewardRemainingYen >= 1000) {
      return { icon: "🎉", text: "たっぷりご褒美いけそう！" };
    }
    if (summary.rewardRemainingYen >= 500) {
      return { icon: "🍰", text: "カフェやパン屋さんOK！" };
    }
    if (summary.distanceKm >= 5) {
      return { icon: "🌿", text: "いい距離歩いた！気分リフレッシュ" };
    }
    return { icon: "🚶", text: "コツコツご褒美ためよう" };
  }, [activeWalks.length, summary.rewardRemainingYen, summary.distanceKm]);

  const primaryTargetWalk = useMemo(() => {
    const found = activeWalks.find((w) => w.id === selectedWalkId);
    return found ?? activeWalks[0] ?? null;
  }, [activeWalks, selectedWalkId]);

  const draftEstimatedFareYen = useMemo(
    () => estimateFareFromKm(distanceKm, settings.farePerKmYen),
    [distanceKm, settings.farePerKmYen]
  );

  const draftSavedFareYen = useMemo(
    () =>
      Math.max(0, (Number(plannedFareYen) || 0) - (Number(actualFareYen) || 0)),
    [plannedFareYen, actualFareYen]
  );

  const pendingQuickPicks = useMemo(
    () => getPendingQuickPicks(quickPicks),
    [quickPicks]
  );

  const unreviewedImportedWalks = useMemo(
    () => activeWalks.filter((w) => w.needsCostReview),
    [activeWalks]
  );

  const switchTab = (next: AppTab) => {
    setActiveTab(next);
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleDistanceChange = (nextDistance: number) => {
    setDistanceKm(nextDistance);
    if (!isStepsManual) {
      setSteps(estimateStepsFromKm(nextDistance));
    }
    if (!isPlannedFareManual) {
      setPlannedFareYen(
        estimateFareFromKm(nextDistance, settings.farePerKmYen)
      );
    }
  };

  const handlePlannedFareChange = (nextFare: number) => {
    setPlannedFareYen(nextFare);
    setIsPlannedFareManual(true);
  };

  const handleResetPlannedFareEstimate = () => {
    setPlannedFareYen(estimateFareFromKm(distanceKm, settings.farePerKmYen));
    setIsPlannedFareManual(false);
  };

  const handleFarePerKmChange = (nextRate: number) => {
    const clamped = Math.max(
      1,
      Math.min(2000, Math.round(Number(nextRate) || 0))
    );
    setSettings((prev) => ({ ...prev, farePerKmYen: clamped }));
    if (!isPlannedFareManual) {
      setPlannedFareYen(estimateFareFromKm(distanceKm, clamped));
    }
    setWalks((prev) =>
      prev.map((w) =>
        w.needsCostReview && w.distanceKm > 0
          ? { ...w, plannedFareYen: estimateFareFromKm(w.distanceKm, clamped) }
          : w
      )
    );
  };

  const handleStepsChange = (nextSteps: number) => {
    setSteps(nextSteps);
    setIsStepsManual(true);
  };

  const handleResetStepsEstimate = () => {
    setSteps(estimateStepsFromKm(distanceKm));
    setIsStepsManual(false);
  };

  const handleSelectWalkFromChart = (walkId: string) => {
    setSelectedWalkId(walkId);
    setMode("single");
  };

  const handleJumpToPendingQuickPicks = async () => {
    setActiveTab("walk");
    const reqId = ++scrollRequestIdRef.current;
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
    if (reqId !== scrollRequestIdRef.current) return;
    const el = quickPickSectionRef.current;
    if (el) {
      await scrollIntoViewAsync(el, { block: "start" });
      if (reqId !== scrollRequestIdRef.current) return;
    }
    setQuickPickFocusTrigger((n) => n + 1);
  };

  const handleFocusWalk = async (
    walkId: string,
    options?: { openEditor?: boolean }
  ) => {
    setActiveTab("logs");
    setLogsView("list");
    setSelectedWalkId(walkId);
    setMode("single");
    if (options?.openEditor) {
      setEditingWalkId(walkId);
    }

    const reqId = ++scrollRequestIdRef.current;
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve());
      });
    });
    if (reqId !== scrollRequestIdRef.current) return;

    const targetEl = walkItemRefs.current.get(walkId);
    if (!targetEl) return;

    await scrollIntoViewAsync(targetEl, { block: "center" });
    if (reqId !== scrollRequestIdRef.current) return;

    setHighlightedWalkId(walkId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedWalkId((curr) => (curr === walkId ? null : curr));
    }, 2600);

    const focusTarget =
      targetEl.querySelector<HTMLElement>(
        options?.openEditor
          ? 'input[name="plannedFareYen"], .walk-log-title-button'
          : ".walk-log-title-button"
      ) ?? targetEl;
    focusTarget.focus({ preventScroll: true });
  };

  const handleFocusRewards = () => {
    switchTab("rewards");
  };

  const handleQuickPickAdd = (category: QuickPickCategory, memo: string) => {
    const draft = createQuickPickDraft(category, {
      memo,
      location: currentLocation,
    });
    setQuickPicks((prev) => [draft, ...prev]);
  };

  const handleApplyMapDistanceToForm = (
    measuredKm: number,
    trackPoints: TrackPoint[]
  ) => {
    setDistanceKm(measuredKm);
    setSteps(estimateStepsFromKm(measuredKm));
    setIsStepsManual(false);
    setPlannedFareYen(estimateFareFromKm(measuredKm, settings.farePerKmYen));
    setIsPlannedFareManual(false);
    setDraftTrackPoints(trackPoints);
    setIsAddDialogOpen(true);
  };

  const handleQuickPickConfirm = (params: {
    item: QuickPickItem;
    amountYen: number;
    category: QuickPickCategory;
    memo: string;
    targetWalkId: string;
  }) => {
    const targetList = isSampleMode ? sampleWalks : walks;
    const result = confirmQuickPick(targetList, params);

    if (params.targetWalkId !== DRAFT_WALK_TARGET_ID) {
      if (isSampleMode) {
        setSampleWalks(result.updatedWalks);
      } else {
        setWalks(result.updatedWalks);
      }
      setSelectedWalkId(params.targetWalkId);
    }

    if (result.draftRewardDeltaYen > 0) {
      setRewardSpentYen(
        (prev) => (Number(prev) || 0) + result.draftRewardDeltaYen
      );
    }
    if (result.draftSustenanceDeltaYen > 0) {
      setSustenanceCostYen(
        (prev) => (Number(prev) || 0) + result.draftSustenanceDeltaYen
      );
    }

    setQuickPicks((prev) =>
      prev.map((q) => (q.id === params.item.id ? result.confirmedItem : q))
    );
  };

  const handleQuickPickDelete = (id: string) => {
    setQuickPicks((prev) => prev.filter((q) => q.id !== id));
  };

  const handleImportQuestAsWalk = (candidate: QuestImportCandidate) => {
    const wasDuplicate =
      findExistingWalkBySessionId(walks, candidate.handoff.sessionId) !== null;
    const newWalk = adaptQuestCandidateToWalk(candidate, {
      farePerKmYen: settings.farePerKmYen,
    });
    setWalks((prev) => [newWalk, ...prev]);
    setIsSampleMode(false);
    setSelectedWalkId(newWalk.id);
    setMode("single");
    setEditingWalkId(null);
    setImportFeedback({
      walkId: newWalk.id,
      walkTitle: newWalk.title,
      date: newWalk.date,
      sessionId: candidate.handoff.sessionId,
      distanceKm: newWalk.distanceKm,
      totalScore: candidate.handoff.totalScore,
      estimatedSavedFareYen: Math.max(
        0,
        newWalk.plannedFareYen - newWalk.actualFareYen
      ),
      memo: newWalk.memo ?? "",
      importedCount: 1,
      wasDuplicate,
    });
  };

  const handleImportQuestBatch = (candidates: QuestImportCandidate[]) => {
    if (candidates.length === 0) return;
    const now = new Date();
    const createdWalks = candidates.map((candidate, idx) =>
      adaptQuestCandidateToWalk(candidate, {
        farePerKmYen: settings.farePerKmYen,
        now,
        walkId: `walk-sq-${now.getTime()}-${idx}`,
      })
    );
    const totalEstimatedFare = createdWalks.reduce(
      (acc, w) => acc + Math.max(0, w.plannedFareYen - w.actualFareYen),
      0
    );
    const first = createdWalks[0];
    setWalks((prev) => [...createdWalks, ...prev]);
    setIsSampleMode(false);
    setSelectedWalkId(first.id);
    setMode("single");
    setEditingWalkId(null);
    setImportFeedback({
      walkId: first.id,
      walkTitle: first.title,
      date: first.date,
      sessionId: candidates[0].handoff.sessionId,
      distanceKm: first.distanceKm,
      totalScore: candidates[0].handoff.totalScore,
      estimatedSavedFareYen: totalEstimatedFare,
      memo: first.memo ?? "",
      importedCount: createdWalks.length,
      wasDuplicate: false,
    });
  };

  const handleUpdateWalk = (walkId: string, patch: WalkEditPatch) => {
    const updater = (prev: WalkInput[]) =>
      prev.map((w) => (w.id === walkId ? { ...w, ...patch } : w));
    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }
    setSelectedWalkId(walkId);
    setEditingWalkId(null);
  };

  const handleQuickConfirmEstimate = (walkId: string) => {
    const updater = (prev: WalkInput[]) =>
      prev.map((w) => (w.id === walkId ? { ...w, needsCostReview: false } : w));
    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }
    setSelectedWalkId(walkId);
    setEditingWalkId(null);
  };

  const handleAttachQuestToWalk = (
    walkId: string,
    candidate: QuestImportCandidate,
    includeDistanceAndTrack: boolean
  ) => {
    const questKm = formatQuestDistanceKm(candidate.handoff.distanceMeters);
    const updater = (prev: WalkInput[]): WalkInput[] =>
      prev.map((w) => {
        if (w.id !== walkId) return w;
        const nextDistance =
          includeDistanceAndTrack && questKm !== null ? questKm : w.distanceKm;
        const nextSteps =
          includeDistanceAndTrack && questKm !== null
            ? estimateStepsFromKm(questKm)
            : w.steps;
        const wasAutoFare =
          w.needsCostReview ||
          w.plannedFareYen === 0 ||
          w.plannedFareYen ===
            estimateFareFromKm(w.distanceKm, settings.farePerKmYen);
        const nextPlannedFare =
          includeDistanceAndTrack && questKm !== null && wasAutoFare
            ? estimateFareFromKm(questKm, settings.farePerKmYen)
            : w.plannedFareYen;
        const nextTrack =
          includeDistanceAndTrack && candidate.trackPoints.length > 0
            ? candidate.trackPoints
            : w.trackPoints;
        return {
          ...w,
          distanceKm: nextDistance,
          steps: nextSteps,
          plannedFareYen: nextPlannedFare,
          trackPoints: nextTrack,
          sourceApp: "sanpo-quests",
          sourceSessionId: candidate.handoff.sessionId,
          memo: w.memo?.trim() ? w.memo : candidate.handoff.memo,
          questHandoff: candidate.handoff,
        };
      });

    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }
    setSelectedWalkId(walkId);
  };

  const handleApplyQuestToDraft = (
    candidate: QuestImportCandidate,
    includeDistanceAndTrack: boolean
  ) => {
    setDraftQuestHandoff(candidate.handoff);
    if (includeDistanceAndTrack) {
      const questKm = formatQuestDistanceKm(candidate.handoff.distanceMeters);
      if (questKm !== null) {
        setDistanceKm(questKm);
        setSteps(estimateStepsFromKm(questKm));
        setIsStepsManual(false);
        setPlannedFareYen(estimateFareFromKm(questKm, settings.farePerKmYen));
        setIsPlannedFareManual(false);
      }
      if (candidate.trackPoints.length > 0) {
        setDraftTrackPoints(candidate.trackPoints);
        setActiveTrack(candidate.trackPoints);
      }
    }
    setIsAddDialogOpen(true);
  };

  const handleDetachQuestFromWalk = (walkId: string) => {
    const updater = (prev: WalkInput[]) =>
      prev.map((w) =>
        w.id === walkId
          ? {
              ...w,
              questHandoff: null,
              sourceApp: null,
              sourceSessionId: null,
              needsCostReview: false,
            }
          : w
      );
    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }
  };

  const handleApplyLiveRewardSpend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryTargetWalk) return;
    const amount = Math.round(Number(liveRewardAmount) || 0);
    if (amount <= 0) return;

    const updater = (prev: WalkInput[]) =>
      prev.map((w) =>
        w.id === primaryTargetWalk.id
          ? applyExpenseToWalk(w, "reward", amount)
          : w
      );

    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }

    const nextRemaining = summary.rewardRemainingYen - amount;
    setLiveBalanceMessage(
      `${amount.toLocaleString()}円を引きました（残り ${nextRemaining.toLocaleString()}円）`
    );
  };

  const handleAddWalk = (e: React.FormEvent) => {
    e.preventDefault();
    const dist = Number(distanceKm) || 0;
    const newWalk: WalkInput = {
      id: `walk-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      title: title.trim() || "名称未設定ウォーク",
      plannedFareYen: Number(plannedFareYen) || 0,
      actualFareYen: Number(actualFareYen) || 0,
      sustenanceCostYen: Number(sustenanceCostYen) || 0,
      rewardSpentYen: Number(rewardSpentYen) || 0,
      distanceKm: dist,
      steps: Math.max(0, Math.round(Number(steps) || 0)),
      durationMinutes: Number(durationMinutes) || 0,
      detourCount: Number(detourCount) || 0,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      memo: draftQuestHandoff?.memo ?? "",
      sourceApp: draftQuestHandoff ? "sanpo-quests" : null,
      sourceSessionId: draftQuestHandoff?.sessionId ?? null,
      needsCostReview: false,
      trackPoints:
        draftTrackPoints.length > 0 ? draftTrackPoints : activeTrack,
      quickPicks: [],
      questHandoff: draftQuestHandoff,
    };
    setWalks((prev) => [newWalk, ...prev]);
    setIsSampleMode(false);
    setSelectedWalkId(newWalk.id);
    setMode("single");
    setIsStepsManual(false);
    setIsPlannedFareManual(false);
    setDraftTrackPoints([]);
    setDraftQuestHandoff(null);
    setIsAddDialogOpen(false);
    switchTab("rewards");
  };

  const handleIncrementDetour = (walkId: string) => {
    const updater = (prev: WalkInput[]) =>
      prev.map((w) =>
        w.id === walkId ? { ...w, detourCount: w.detourCount + 1 } : w
      );
    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }
  };

  const handleRequestDeleteWalk = (walk: WalkInput) => {
    setPendingDeleteWalk(walk);
  };

  const handleEnterSampleMode = () => {
    setSampleWalks(SAMPLE_WALKS);
    setIsSampleMode(true);
    setSelectedWalkId(SAMPLE_WALKS[0]?.id ?? "");
  };

  const handleExitSampleMode = () => {
    setIsSampleMode(false);
    setSelectedWalkId(walks[0]?.id ?? "");
  };

  const handleConfirmDialogClose = () => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    const choice = dialog.returnValue;
    dialog.returnValue = "";

    if (choice === "delete" && pendingDeleteWalk) {
      const targetId = pendingDeleteWalk.id;
      const nextList = activeWalks.filter((w) => w.id !== targetId);
      if (isSampleMode) {
        setSampleWalks(nextList);
      } else {
        setWalks(nextList);
      }
      if (selectedWalkId === targetId) {
        setSelectedWalkId(nextList[0]?.id ?? "");
      }
      if (editingWalkId === targetId) {
        setEditingWalkId(null);
      }
      if (importFeedback?.walkId === targetId) {
        setImportFeedback(null);
      }
    }
    setPendingDeleteWalk(null);
  };

  const spentRatioPct =
    summary.grossSavedFareYen > 0
      ? Math.min(
          100,
          Math.round((summary.rewardSpentYen / summary.grossSavedFareYen) * 100)
        )
      : 0;

  return (
    <div className="app-frame">
      {/* Compact Sticky App Bar */}
      <header className="top-bar">
        <div className="top-bar-inner">
          <div className="brand-title">
            <span className="brand-icon" aria-hidden="true">
              🚶
            </span>
            <h1 className="brand-name">さんぽご褒美</h1>
          </div>

          <div className="top-bar-actions">
            <button
              type="button"
              className="top-add-btn"
              onClick={() => setIsAddDialogOpen(true)}
            >
              <span aria-hidden="true">＋</span>
              <span>追加</span>
            </button>
            <button
              type="button"
              className="top-icon-btn"
              onClick={() => setIsSettingsOpen(true)}
              aria-label={`設定を開く（現在 ${settings.farePerKmYen}円/km）`}
              title="設定・サンプル表示"
            >
              <span aria-hidden="true">⚙️</span>
            </button>
          </div>
        </div>
      </header>

      <main className="app-shell">
        {/* Sample Mode Compact Strip */}
        {isSampleMode && (
          <div className="context-notice is-sample" role="status">
            <span>👀 サンプル表示中（{sampleWalks.length}件）</span>
            <button
              type="button"
              className="context-notice-action"
              onClick={handleExitSampleMode}
            >
              自分のおさんぽへ ({walks.length})
            </button>
          </div>
        )}

        {/* Scope Selector (Single vs Cumulative) */}
        {activeWalks.length > 0 && (
          <section className="scope-bar" aria-label="集計対象の切替">
            <div className="scope-toggle" role="group" aria-label="集計モード">
              <button
                type="button"
                className={`scope-btn${mode === "single" ? " is-active" : ""}`}
                aria-pressed={mode === "single"}
                onClick={() => setMode("single")}
              >
                単発
              </button>
              <button
                type="button"
                className={`scope-btn${mode === "cumulative" ? " is-active" : ""}`}
                aria-pressed={mode === "cumulative"}
                onClick={() => setMode("cumulative")}
              >
                累計 ({activeWalks.length})
              </button>
            </div>

            {mode === "single" ? (
              <select
                className="scope-select"
                value={primaryTargetWalk?.id ?? ""}
                onChange={(e) => setSelectedWalkId(e.target.value)}
                aria-label="表示するおさんぽを選択"
              >
                {activeWalks.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.date.slice(5)} {w.title}（{w.distanceKm}km）
                  </option>
                ))}
              </select>
            ) : (
              <span className="scope-cumulative-label">
                全 {activeWalks.length} 回のおさんぽを合算中
              </span>
            )}
          </section>
        )}

        {/* Actionable Attention Chips (Compact, Non-Stacking) */}
        {(pendingQuickPicks.length > 0 || unreviewedImportedWalks.length > 0) && (
          <div className="attention-strip" role="status" aria-live="polite">
            {pendingQuickPicks.length > 0 && (
              <button
                type="button"
                className="attention-chip attention-chip--pick"
                onClick={() => {
                  void handleJumpToPendingQuickPicks();
                }}
              >
                <span aria-hidden="true">🏷️</span>
                <span>未入力ポチッ {pendingQuickPicks.length}件</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
            {unreviewedImportedWalks.length > 0 && (
              <button
                type="button"
                className="attention-chip attention-chip--review"
                onClick={() => {
                  void handleFocusWalk(unreviewedImportedWalks[0].id, {
                    openEditor: true,
                  });
                }}
              >
                <span aria-hidden="true">📝</span>
                <span>金額目安のまま {unreviewedImportedWalks.length}件</span>
                <span aria-hidden="true">›</span>
              </button>
            )}
          </div>
        )}

        {/* ============================================================
            TAB 1: REWARDS (HOME / DASHBOARD)
           ============================================================ */}
        {activeTab === "rewards" && (
          <div className="tab-view">
            {activeWalks.length === 0 ? (
              <section className="onboarding-card" aria-label="はじめに">
                <div className="onboarding-emoji" aria-hidden="true">
                  🚶🍰
                </div>
                <h2 className="onboarding-title">
                  歩いたぶんだけ、ご褒美がたまる
                </h2>
                <p className="onboarding-desc">
                  浮いた交通費がそのままご褒美枠に。水分・飴などの補給コストは別枠なので、ご褒美枠は減りません。
                </p>
                <div className="onboarding-actions">
                  <button
                    type="button"
                    className="primary-button onboarding-primary"
                    onClick={() => setIsAddDialogOpen(true)}
                  >
                    ＋ 最初のおさんぽを追加する
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={handleEnterSampleMode}
                  >
                    👀 サンプルで動きを試す
                  </button>
                </div>
              </section>
            ) : (
              <>
                {/* Main Budget Formula Hero Card */}
                <section className="budget-hero" aria-label="ご褒美収支サマリー">
                  <div className="budget-hero-top">
                    <span className="budget-hero-label">いま使えるご褒美</span>
                    <span className="budget-mood-badge" role="status">
                      <span aria-hidden="true">{moodMessage.icon}</span>
                      <span>{moodMessage.text}</span>
                    </span>
                  </div>

                  <div className="budget-hero-amount">
                    <strong className="budget-number">
                      {summary.rewardRemainingYen.toLocaleString()}
                    </strong>
                    <span className="budget-yen">円</span>
                  </div>

                  {/* Visual Formula: Saved - Spent = Remaining */}
                  <div className="budget-formula">
                    <div className="budget-formula-track" aria-hidden="true">
                      <div
                        className="budget-formula-spent"
                        style={{ width: `${spentRatioPct}%` }}
                      />
                    </div>
                    <div className="budget-formula-row">
                      <span>
                        🚃 浮いた交通費{" "}
                        <strong>
                          {summary.grossSavedFareYen.toLocaleString()}円
                        </strong>
                      </span>
                      <span>
                        − 🍰 使用済み{" "}
                        <strong>
                          {summary.rewardSpentYen.toLocaleString()}円
                        </strong>
                      </span>
                    </div>
                  </div>

                  {/* Quick Spend Action (Expandable to reduce visual clutter) */}
                  {primaryTargetWalk && (
                    <div className="budget-spend-wrap">
                      <button
                        type="button"
                        className={`budget-spend-toggle${isSpendOpen ? " is-open" : ""}`}
                        aria-expanded={isSpendOpen}
                        onClick={() => {
                          setIsSpendOpen((prev) => !prev);
                          setLiveBalanceMessage("");
                        }}
                      >
                        <span>🍰 ご褒美を使った分を引く</span>
                        <span className="budget-spend-chevron" aria-hidden="true">
                          {isSpendOpen ? "▲" : "▼"}
                        </span>
                      </button>

                      {isSpendOpen && (
                        <form
                          onSubmit={handleApplyLiveRewardSpend}
                          className="budget-spend-drawer"
                        >
                          <div className="budget-spend-target">
                            反映先：{primaryTargetWalk.date.slice(5)}「
                            {primaryTargetWalk.title}」
                          </div>
                          <div
                            className="quick-amount-chips"
                            role="group"
                            aria-label="よく使う金額"
                          >
                            {[300, 500, 800, 1000].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className={`quick-chip${Number(liveRewardAmount) === preset ? " is-active" : ""}`}
                                onClick={() =>
                                  setLiveRewardAmount(String(preset))
                                }
                              >
                                {preset.toLocaleString()}円
                              </button>
                            ))}
                          </div>
                          <div className="budget-spend-input-row">
                            <input
                              id={quickRewardAmountId}
                              type="number"
                              inputMode="numeric"
                              min={1}
                              step={10}
                              value={liveRewardAmount}
                              onChange={(e) =>
                                setLiveRewardAmount(e.target.value)
                              }
                              className="live-reward-input"
                              aria-label="ご褒美に使った金額（円）"
                            />
                            <span className="live-reward-unit">円</span>
                            <button
                              type="submit"
                              className="reward-action-button"
                            >
                              反映する
                            </button>
                          </div>
                          {liveBalanceMessage && (
                            <p
                              className="live-reward-feedback"
                              role="status"
                              aria-live="polite"
                            >
                              {liveBalanceMessage}
                            </p>
                          )}
                        </form>
                      )}
                    </div>
                  )}
                </section>

                {/* Two Compact Companion Cards: Separate Sustenance + Walk Stats */}
                <section className="sub-metrics-grid" aria-label="別枠と歩行データ">
                  <div className="sub-metric-card sub-metric-card--sustenance">
                    <div className="sub-metric-head">
                      <span>💧 補給（別枠）</span>
                      <span className="sub-metric-pill">減らない</span>
                    </div>
                    <strong className="sub-metric-value">
                      {summary.sustenanceCostYen.toLocaleString()} 円
                    </strong>
                    <div className="sub-metric-foot">水分・飴・グミなど</div>
                  </div>

                  <div className="sub-metric-card sub-metric-card--walk">
                    <div className="sub-metric-head">
                      <span>👟 歩いた距離</span>
                    </div>
                    <strong className="sub-metric-value">
                      {summary.distanceKm} km
                    </strong>
                    <div className="sub-metric-foot">
                      <span className="nowrap-chunk">
                        {summary.totalSteps.toLocaleString()}歩
                      </span>
                      <span aria-hidden="true">・</span>
                      <span className="nowrap-chunk">
                        {summary.durationMinutes}分
                      </span>
                      <span aria-hidden="true">・</span>
                      <span className="nowrap-chunk">
                        寄り道{summary.detourCount}
                      </span>
                    </div>
                  </div>
                </section>
              </>
            )}

            {/* Reward Conversion Rules */}
            <section className="section-block" aria-label="ご褒美換算">
              <div className="section-header">
                <h2 className="section-title">
                  <span aria-hidden="true">🎁</span>
                  <span>ご褒美に換算すると</span>
                </h2>
                <div
                  className="filter-pills"
                  role="group"
                  aria-label="パターン絞り込み"
                >
                  {(
                    ["all", "instant", "accumulate", "distance_linked"] as const
                  ).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPatternFilter(p)}
                      className={`filter-pill${patternFilter === p ? " is-active" : ""}`}
                      aria-pressed={patternFilter === p}
                    >
                      {p === "all" ? "すべて" : PATTERN_LABELS[p]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rules-list">
                {evaluatedRules.map(
                  ({ rule, displayValue, integerUnits, remainderToNext }) => {
                    const maxStep = rule.unitAmount > 0 ? rule.unitAmount : 1;
                    const currentStep = Math.max(
                      0,
                      Math.min(maxStep, maxStep - remainderToNext)
                    );
                    const progressPct = Math.round(
                      (currentStep / maxStep) * 100
                    );
                    const nextUnitLabel = rule.basis === "fare" ? "円" : "km";

                    return (
                      <article
                        key={rule.id}
                        className={`rule-card rule-card--${rule.pattern}${integerUnits > 0 ? " is-achieved" : ""}`}
                      >
                        <div className="rule-card-main">
                          <div className="rule-card-info">
                            <div className="rule-card-tags">
                              <span className="rule-badge">
                                {PATTERN_ICONS[rule.pattern]}{" "}
                                {PATTERN_FULL_LABELS[rule.pattern]}
                              </span>
                              {integerUnits > 0 && (
                                <span className="rule-achieved-tag">
                                  {integerUnits} 達成
                                </span>
                              )}
                            </div>
                            <div className="rule-name">{rule.name}</div>
                            <p className="rule-description">
                              {rule.description}
                            </p>
                          </div>

                          <div className="rule-value-box">
                            <span className="rule-value">{displayValue}</span>
                            <span className="rule-unit">{rule.unitLabel}</span>
                          </div>
                        </div>

                        <div className="rule-progress-wrap">
                          <progress
                            className="rule-progress"
                            max={maxStep}
                            value={currentStep}
                            aria-label={`${rule.name}の次までの進捗（${progressPct}%）`}
                          />
                          <div className="rule-next">
                            次まであと{" "}
                            <strong>
                              {remainderToNext} {nextUnitLabel}
                            </strong>
                          </div>
                        </div>
                      </article>
                    );
                  }
                )}
              </div>
            </section>
          </div>
        )}

        {/* ============================================================
            TAB 2: WALKING (QUICK PICK + MAP)
           ============================================================ */}
        {activeTab === "walk" && (
          <div className="tab-view">
            <QuickPickPanel
              items={quickPicks}
              walks={activeWalks}
              defaultTargetWalkId={
                primaryTargetWalk?.id ?? DRAFT_WALK_TARGET_ID
              }
              sectionRef={quickPickSectionRef}
              focusTrigger={quickPickFocusTrigger}
              onQuickAdd={handleQuickPickAdd}
              onConfirm={handleQuickPickConfirm}
              onDelete={handleQuickPickDelete}
            />

            <WalkMap
              activeTrack={activeTrack}
              selectedWalkTrack={primaryTargetWalk?.trackPoints ?? []}
              selectedWalkTitle={primaryTargetWalk?.title}
              farePerKmYen={settings.farePerKmYen}
              onChangeActiveTrack={setActiveTrack}
              onApplyDistanceToForm={handleApplyMapDistanceToForm}
              onCurrentLocationChange={setCurrentLocation}
            />
          </div>
        )}

        {/* ============================================================
            TAB 3: LOGS & CHART
           ============================================================ */}
        {activeTab === "logs" && (
          <div className="tab-view">
            <div className="subview-header">
              <div
                className="subview-switch"
                role="group"
                aria-label="記録の表示形式"
              >
                <button
                  type="button"
                  className={`subview-btn${logsView === "list" ? " is-active" : ""}`}
                  aria-pressed={logsView === "list"}
                  onClick={() => setLogsView("list")}
                >
                  📋 一覧（{activeWalks.length}）
                </button>
                <button
                  type="button"
                  className={`subview-btn${logsView === "chart" ? " is-active" : ""}`}
                  aria-pressed={logsView === "chart"}
                  onClick={() => setLogsView("chart")}
                >
                  📊 グラフ
                </button>
              </div>
            </div>

            {logsView === "chart" ? (
              <WalkChart
                walks={activeWalks}
                selectedWalkId={selectedWalkId}
                onSelectWalk={handleSelectWalkFromChart}
                onLoadSample={isSampleMode ? undefined : handleEnterSampleMode}
              />
            ) : (
              <section className="section-block" aria-label="おさんぽ履歴一覧">
                {activeWalks.length === 0 ? (
                  <div className="empty-state">
                    <p className="empty-state-text">
                      {isSampleMode
                        ? "サンプルをすべて削除しました。自分のおさんぽに戻るか、もう一度サンプルを読み込めます。"
                        : "まだおさんぽがありません。右上の「＋ 追加」から登録するか、サンプルで動きを試せます。"}
                    </p>
                    <div className="empty-state-actions">
                      {!isSampleMode && (
                        <button
                          type="button"
                          onClick={() => setIsAddDialogOpen(true)}
                          className="primary-button"
                        >
                          ＋ おさんぽを追加する
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={
                          isSampleMode
                            ? handleExitSampleMode
                            : handleEnterSampleMode
                        }
                        className="secondary-button"
                      >
                        {isSampleMode ? "自分のおさんぽに戻る" : "サンプルを見る"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <ul className="walk-log-list">
                    {activeWalks.map((w) => {
                      const saved = Math.max(
                        0,
                        w.plannedFareYen - w.actualFareYen
                      );
                      const isSelected =
                        mode === "single" && w.id === selectedWalkId;
                      const isEditing = editingWalkId === w.id;
                      const editPanelId = `walk-edit-${w.id}`;
                      const walkMemo =
                        w.memo?.trim() || w.questHandoff?.memo?.trim() || "";
                      const isFromQuests =
                        w.sourceApp === "sanpo-quests" ||
                        Boolean(w.questHandoff);

                      return (
                        <li
                          key={w.id}
                          ref={(node) => {
                            if (node) {
                              walkItemRefs.current.set(w.id, node);
                            } else {
                              walkItemRefs.current.delete(w.id);
                            }
                          }}
                          tabIndex={-1}
                          className={`walk-log-item${isSelected ? " is-selected" : ""}${w.needsCostReview ? " needs-review" : ""}${highlightedWalkId === w.id ? " is-just-focused" : ""}`}
                        >
                          <div className="walk-card-top">
                            <span className="walk-date-chip">{w.date}</span>
                            {isSelected && (
                              <span className="walk-selected-pill">選択中</span>
                            )}
                            {isFromQuests && (
                              <span className="walk-source-chip">
                                🧭 Quests
                                {w.questHandoff
                                  ? ` ${w.questHandoff.totalScore}pt`
                                  : ""}
                              </span>
                            )}
                            {w.needsCostReview && (
                              <span className="walk-review-badge">
                                金額目安
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            className="walk-log-title-button"
                            onClick={() => {
                              setSelectedWalkId(w.id);
                              setMode("single");
                            }}
                          >
                            {w.title}
                          </button>

                          {walkMemo && (
                            <p className="walk-log-memo">{walkMemo}</p>
                          )}

                          {/* Primary metrics: clear visual hierarchy */}
                          <div className="walk-card-primary-stats">
                            <div className="walk-stat-main">
                              <span className="walk-stat-label">浮いた交通費</span>
                              <strong className="walk-stat-val is-fare">
                                {saved.toLocaleString()}円
                              </strong>
                            </div>
                            <div className="walk-stat-main">
                              <span className="walk-stat-label">距離・歩数</span>
                              <strong className="walk-stat-val">
                                {w.distanceKm}km
                                <small>
                                  {" "}
                                  ({w.steps.toLocaleString()}歩)
                                </small>
                              </strong>
                            </div>
                          </div>

                          {/* Secondary metrics: subtle inline summary */}
                          <div className="walk-card-substats">
                            <span>💧 補給 {w.sustenanceCostYen.toLocaleString()}円</span>
                            {w.rewardSpentYen > 0 && (
                              <span>
                                🍰 ご褒美 {w.rewardSpentYen.toLocaleString()}円
                              </span>
                            )}
                            {w.durationMinutes > 0 && (
                              <span>⏱️ {w.durationMinutes}分</span>
                            )}
                            <span>📍 寄り道 {w.detourCount}</span>
                            {(w.trackPoints?.length ?? 0) >= 2 && (
                              <span>🗺️ 経路あり</span>
                            )}
                          </div>

                          <div className="walk-log-actions">
                            <button
                              type="button"
                              aria-expanded={isEditing}
                              aria-controls={editPanelId}
                              onClick={() =>
                                setEditingWalkId((curr) =>
                                  curr === w.id ? null : w.id
                                )
                              }
                              className={
                                w.needsCostReview
                                  ? "edit-review-button"
                                  : "secondary-button walk-action-btn"
                              }
                            >
                              ✏️{" "}
                              {isEditing
                                ? "閉じる"
                                : w.needsCostReview
                                  ? "金額を確定"
                                  : "編集"}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleIncrementDetour(w.id)}
                              className="detour-button walk-action-btn"
                            >
                              ✨ 寄り道 +1
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestDeleteWalk(w)}
                              aria-label={`${w.date} ${w.title} を削除`}
                              className="delete-outline-button walk-delete-btn"
                            >
                              削除
                            </button>
                          </div>

                          {isEditing && (
                            <WalkEditForm
                              walk={w}
                              farePerKmYen={settings.farePerKmYen}
                              panelId={editPanelId}
                              onSave={handleUpdateWalk}
                              onQuickConfirmEstimate={
                                handleQuickConfirmEstimate
                              }
                              onCancel={() => setEditingWalkId(null)}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}

        {/* ============================================================
            TAB 4: SYNC & SHARE (SANPO QUESTS + NOTE SUMMARY)
           ============================================================ */}
        {activeTab === "sync" && (
          <div className="tab-view">
            <QuestsSyncPanel
              mode={mode}
              targetWalks={targetWalks}
              primaryWalk={primaryTargetWalk}
              allWalks={activeWalks}
              rules={rules}
              summary={summary}
              farePerKmYen={settings.farePerKmYen}
              onOpenSettings={() => setIsSettingsOpen(true)}
              draftQuestHandoff={draftQuestHandoff}
              importFeedback={importFeedback}
              onDismissImportFeedback={() => setImportFeedback(null)}
              onFocusWalk={(walkId, opts) => {
                void handleFocusWalk(walkId, opts);
              }}
              onFocusRewards={handleFocusRewards}
              onImportAsNewWalk={handleImportQuestAsWalk}
              onImportBatch={handleImportQuestBatch}
              onAttachToWalk={handleAttachQuestToWalk}
              onApplyToDraft={handleApplyQuestToDraft}
              onDetachFromWalk={handleDetachQuestFromWalk}
            />
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="bottom-nav" aria-label="メインメニュー">
        <div className="bottom-nav-inner">
          <button
            type="button"
            className="bottom-nav-btn"
            aria-current={activeTab === "rewards" ? "page" : undefined}
            onClick={() => switchTab("rewards")}
          >
            <span className="bottom-nav-icon" aria-hidden="true">
              🍰
            </span>
            <span className="bottom-nav-label">ご褒美</span>
          </button>

          <button
            type="button"
            className="bottom-nav-btn"
            aria-current={activeTab === "walk" ? "page" : undefined}
            onClick={() => switchTab("walk")}
          >
            <span className="bottom-nav-icon" aria-hidden="true">
              🚶
            </span>
            <span className="bottom-nav-label">散歩中</span>
            {pendingQuickPicks.length > 0 && (
              <span
                className="bottom-nav-badge"
                aria-label={`未入力 ${pendingQuickPicks.length}件`}
              >
                {pendingQuickPicks.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className="bottom-nav-btn"
            aria-current={activeTab === "logs" ? "page" : undefined}
            onClick={() => switchTab("logs")}
          >
            <span className="bottom-nav-icon" aria-hidden="true">
              📖
            </span>
            <span className="bottom-nav-label">履歴</span>
            {unreviewedImportedWalks.length > 0 && (
              <span
                className="bottom-nav-badge is-info"
                aria-label={`確認待ち ${unreviewedImportedWalks.length}件`}
              >
                {unreviewedImportedWalks.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className="bottom-nav-btn"
            aria-current={activeTab === "sync" ? "page" : undefined}
            onClick={() => switchTab("sync")}
          >
            <span className="bottom-nav-icon" aria-hidden="true">
              🔗
            </span>
            <span className="bottom-nav-label">連携</span>
          </button>
        </div>
      </nav>

      {/* Add Walk Modal */}
      <WalkAddDialog
        open={isAddDialogOpen}
        onClose={() => setIsAddDialogOpen(false)}
        onSubmit={handleAddWalk}
        title={title}
        onTitleChange={setTitle}
        distanceKm={distanceKm}
        onDistanceChange={handleDistanceChange}
        plannedFareYen={plannedFareYen}
        isPlannedFareManual={isPlannedFareManual}
        draftEstimatedFareYen={draftEstimatedFareYen}
        farePerKmYen={settings.farePerKmYen}
        onPlannedFareChange={handlePlannedFareChange}
        onResetPlannedFareEstimate={handleResetPlannedFareEstimate}
        actualFareYen={actualFareYen}
        onActualFareChange={setActualFareYen}
        sustenanceCostYen={sustenanceCostYen}
        onSustenanceCostChange={setSustenanceCostYen}
        rewardSpentYen={rewardSpentYen}
        onRewardSpentChange={setRewardSpentYen}
        steps={steps}
        isStepsManual={isStepsManual}
        onStepsChange={handleStepsChange}
        onResetStepsEstimate={handleResetStepsEstimate}
        durationMinutes={durationMinutes}
        onDurationChange={setDurationMinutes}
        detourCount={detourCount}
        onDetourCountChange={setDetourCount}
        draftSavedFareYen={draftSavedFareYen}
        draftTrackPoints={draftTrackPoints}
        draftQuestHandoff={draftQuestHandoff}
      />

      {/* Settings & Privacy Modal */}
      <SettingsDialog
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        farePerKmYen={settings.farePerKmYen}
        onFarePerKmChange={handleFarePerKmChange}
        isSampleMode={isSampleMode}
        myWalksCount={walks.length}
        onEnterSampleMode={handleEnterSampleMode}
        onExitSampleMode={handleExitSampleMode}
      />

      {/* Destructive Delete Confirmation Dialog */}
      <dialog
        ref={confirmDialogRef}
        className="confirm-dialog"
        aria-labelledby={confirmDialogTitleId}
        onClose={handleConfirmDialogClose}
      >
        <h1 id={confirmDialogTitleId} className="confirm-dialog-title">
          このおさんぽを削除しますか？
        </h1>
        <p className="confirm-dialog-message">
          {pendingDeleteWalk
            ? `「${pendingDeleteWalk.date} ${pendingDeleteWalk.title}」を削除します。この操作は取り消せません。`
            : ""}
        </p>
        <form method="dialog" className="confirm-dialog-actions">
          <button
            ref={cancelButtonRef}
            type="submit"
            value="cancel"
            className="secondary-button"
          >
            キャンセル
          </button>
          <button type="submit" value="delete" className="danger-button">
            削除する
          </button>
        </form>
      </dialog>
    </div>
  );
}
