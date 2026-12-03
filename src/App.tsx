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
import { WalkChart } from "./WalkChart";
import { WalkEditForm, WalkEditPatch } from "./WalkEditForm";
import { WalkMap } from "./WalkMap";

const PATTERN_LABELS: Record<PresetPatternId, string> = {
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
  const [quickPickFocusTrigger, setQuickPickFocusTrigger] = useState(0);
  const [importFeedback, setImportFeedback] =
    useState<ImportFeedbackState | null>(null);
  const [highlightedWalkId, setHighlightedWalkId] = useState<string | null>(
    null
  );
  const quickPickSectionRef = useRef<HTMLElement>(null);
  const walkFormSectionRef = useRef<HTMLElement>(null);
  const rewardsSectionRef = useRef<HTMLElement>(null);
  const rewardsHeadingRef = useRef<HTMLHeadingElement>(null);
  const walkItemRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const scrollRequestIdRef = useRef(0);
  const highlightTimerRef = useRef<number | null>(null);
  const [mode, setMode] = useState<"single" | "cumulative">("single");
  const [selectedWalkId, setSelectedWalkId] = useState<string>(
    () => walks[0]?.id ?? ""
  );
  const [editingWalkId, setEditingWalkId] = useState<string | null>(null);
  const [patternFilter, setPatternFilter] = useState<"all" | PresetPatternId>("all");
  const [pendingDeleteWalk, setPendingDeleteWalk] = useState<WalkInput | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmDialogTitleId = useId();
  const stepsInputId = useId();
  const stepsHintId = useId();
  const plannedFareInputId = useId();
  const fareRateInputId = useId();
  const quickRewardAmountId = useId();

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

  // Live reward expense logger state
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
    // React の autoFocus は HTML autofocus 属性を出力しないため、ネイティブ showModal() の初期フォーカス用に付与する
    cancelButtonRef.current?.setAttribute("autofocus", "");
  }, []);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (pendingDeleteWalk && dialog && !dialog.open) {
      dialog.showModal();
    }
  }, [pendingDeleteWalk]);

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
      return { icon: "👟", text: "最初のおさんぽを記録してみよう！" };
    }
    if (summary.rewardRemainingYen >= 1000) {
      return { icon: "🎉", text: "たっぷりご褒美タイムいけそう！" };
    }
    if (summary.rewardRemainingYen >= 500) {
      return { icon: "🍰", text: "プチご褒美OK！カフェやパン屋さんへ" };
    }
    if (summary.distanceKm >= 5) {
      return { icon: "🌿", text: "いい距離歩いた！気分リフレッシュ" };
    }
    return { icon: "🚶", text: "少しずつご褒美をためていこう" };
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
    () => Math.max(0, (Number(plannedFareYen) || 0) - (Number(actualFareYen) || 0)),
    [plannedFareYen, actualFareYen]
  );

  const handleDistanceChange = (nextDistance: number) => {
    setDistanceKm(nextDistance);
    if (!isStepsManual) {
      setSteps(estimateStepsFromKm(nextDistance));
    }
    if (!isPlannedFareManual) {
      setPlannedFareYen(estimateFareFromKm(nextDistance, settings.farePerKmYen));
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
    const clamped = Math.max(1, Math.min(2000, Math.round(Number(nextRate) || 0)));
    setSettings((prev) => ({ ...prev, farePerKmYen: clamped }));
    if (!isPlannedFareManual) {
      setPlannedFareYen(estimateFareFromKm(distanceKm, clamped));
    }
    // Keep auto-estimated walks (`needsCostReview: true`) synced with the new per-km rate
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

  const pendingQuickPicks = useMemo(
    () => getPendingQuickPicks(quickPicks),
    [quickPicks]
  );

  const unreviewedImportedWalks = useMemo(
    () => activeWalks.filter((w) => w.needsCostReview),
    [activeWalks]
  );

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const handleJumpToPendingQuickPicks = async () => {
    const el = quickPickSectionRef.current;
    if (!el) return;
    const reqId = ++scrollRequestIdRef.current;
    await scrollIntoViewAsync(el, { block: "start" });
    if (reqId !== scrollRequestIdRef.current) return;
    setQuickPickFocusTrigger((n) => n + 1);
  };

  const handleFocusWalk = async (
    walkId: string,
    options?: { openEditor?: boolean }
  ) => {
    setSelectedWalkId(walkId);
    setMode("single");
    if (options?.openEditor) {
      setEditingWalkId(walkId);
    }

    const reqId = ++scrollRequestIdRef.current;
    // Wait a tick so React flushes newly mounted card/editor DOM nodes
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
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

  const handleFocusRewards = async () => {
    const section = rewardsSectionRef.current;
    if (!section) return;
    const reqId = ++scrollRequestIdRef.current;
    await scrollIntoViewAsync(section, { block: "start" });
    if (reqId !== scrollRequestIdRef.current) return;
    rewardsHeadingRef.current?.focus({ preventScroll: true });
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
    walkFormSectionRef.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "start",
    });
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
      setRewardSpentYen((prev) => (Number(prev) || 0) + result.draftRewardDeltaYen);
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
          w.plannedFareYen === estimateFareFromKm(w.distanceKm, settings.farePerKmYen);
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
        w.id === primaryTargetWalk.id ? applyExpenseToWalk(w, "reward", amount) : w
      );

    if (isSampleMode) {
      setSampleWalks(updater);
    } else {
      setWalks(updater);
    }

    const nextRemaining = summary.rewardRemainingYen - amount;
    setLiveBalanceMessage(
      `「${primaryTargetWalk.title}」にご褒美支出 ${amount.toLocaleString()}円 を反映しました（残余枠：${nextRemaining.toLocaleString()}円）`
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
  };

  const handleIncrementDetour = (walkId: string) => {
    const updater = (prev: WalkInput[]) =>
      prev.map((w) => (w.id === walkId ? { ...w, detourCount: w.detourCount + 1 } : w));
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

  return (
    <main className="app-shell">
      <header className="hero-header">
        <div>
          <div className="hero-eyebrow">
            <span aria-hidden="true">🌿</span>
            <span>週末おさんぽ＆ご褒美手帳</span>
          </div>
          <h1 className="hero-title">
            <span aria-hidden="true">🚶 </span>さんぽご褒美シミュレータ
          </h1>
          <p className="hero-subtitle">
            歩いたぶんだけ、ご褒美がたまる！水分・飴・グミなどの補給コストは別枠なので、ご褒美枠は減りません。
          </p>
          <p className="hero-privacy-note">
            <span aria-hidden="true">🔒</span>
            <span>
              記録はこのスマホやパソコンの中だけで完結し、外部サーバーへデータが送信されることはありません。
            </span>
          </p>
        </div>
        <div className="hero-mood-pill" role="status" aria-live="polite">
          <span aria-hidden="true">{moodMessage.icon}</span>
          <span>{moodMessage.text}</span>
        </div>
      </header>

      {pendingQuickPicks.length > 0 && (
        <div className="pending-badge-banner" role="status" aria-live="polite">
          <div className="pending-badge-text">
            <span className="pending-badge-count" aria-hidden="true">
              {pendingQuickPicks.length}
            </span>
            <span>
              <strong>未入力のポチッが {pendingQuickPicks.length} 件</strong>
              あります。休憩中や帰宅後に金額を確定しましょう。
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void handleJumpToPendingQuickPicks();
            }}
            className="pending-badge-jump-button"
          >
            金額を入力する ↓
          </button>
        </div>
      )}

      {unreviewedImportedWalks.length > 0 && (
        <div className="review-reminder-banner" role="status" aria-live="polite">
          <div className="pending-badge-text">
            <span className="review-badge-count" aria-hidden="true">
              {unreviewedImportedWalks.length}
            </span>
            <span>
              <strong>
                金額が目安のままの取込記録が {unreviewedImportedWalks.length} 件
              </strong>
              あります。空いた時間に運賃や「補給・ご褒美」を書き込めます。
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void handleFocusWalk(unreviewedImportedWalks[0].id, {
                openEditor: true,
              });
            }}
            className="review-reminder-jump-button"
          >
            金額を書き込む ↓
          </button>
        </div>
      )}

      {isSampleMode && (
        <div className="sample-mode-banner" role="status" aria-live="polite">
          <div className="sample-mode-text">
            <span aria-hidden="true">👀</span>
            <span>
              <strong>サンプルデータを表示中（{sampleWalks.length}件）</strong>
              　自分の記録には影響しません。
            </span>
          </div>
          <button
            type="button"
            onClick={handleExitSampleMode}
            className="primary-button sample-exit-button"
          >
            自分の記録に戻る（{walks.length}件）
          </button>
        </div>
      )}

      <section className="control-bar" aria-label="表示切替">
        <div className="segmented-control" role="group" aria-label="集計モード">
          <button
            type="button"
            onClick={() => setMode("single")}
            className={`pill-button${mode === "single" ? " is-active" : ""}`}
            aria-pressed={mode === "single"}
          >
            単発表示
          </button>
          <button
            type="button"
            onClick={() => setMode("cumulative")}
            className={`pill-button${mode === "cumulative" ? " is-active" : ""}`}
            aria-pressed={mode === "cumulative"}
          >
            累積表示（全 {activeWalks.length} 件）
          </button>
        </div>

        {mode === "single" &&
          (activeWalks.length > 0 ? (
            <select
              className="walk-select"
              value={selectedWalkId}
              onChange={(e) => setSelectedWalkId(e.target.value)}
              aria-label="対象ウォーク選択"
            >
              {activeWalks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.date} — {w.title}（{w.distanceKm}km）
                </option>
              ))}
            </select>
          ) : (
            <span className="summary-meta">記録がありません</span>
          ))}

        {isSampleMode ? (
          <button type="button" onClick={handleExitSampleMode} className="ghost-button">
            自分の記録に戻る
          </button>
        ) : (
          <button type="button" onClick={handleEnterSampleMode} className="ghost-button">
            サンプルを見る
          </button>
        )}
      </section>

      <section className="summary-grid" aria-label="集計サマリー">
        <div className="summary-card summary-card--fare">
          <div className="summary-label">
            <span aria-hidden="true">🚃</span>
            <span>浮いた交通費（グロス）</span>
          </div>
          <strong className="summary-value">
            {summary.grossSavedFareYen.toLocaleString()} 円
          </strong>
          <div className="summary-meta">歩いたおかげで節約できた運賃</div>
        </div>

        <div className="summary-card summary-card--reward">
          <div className="summary-label">
            <span aria-hidden="true">🍰</span>
            <span>ご褒美に使える残余枠</span>
          </div>
          <strong className="summary-value">
            {summary.rewardRemainingYen.toLocaleString()} 円
          </strong>
          <div className="summary-meta">
            使用済みご褒美: {summary.rewardSpentYen.toLocaleString()} 円
          </div>
        </div>

        <div className="summary-card summary-card--sustenance">
          <div className="summary-label">
            <span aria-hidden="true">💧</span>
            <span>補給コスト（別枠）</span>
          </div>
          <strong className="summary-value">
            {summary.sustenanceCostYen.toLocaleString()} 円
          </strong>
          <div className="summary-meta">水分・飴・グミ等（減額対象外）</div>
        </div>

        <div className="summary-card summary-card--walk">
          <div className="summary-label">
            <span aria-hidden="true">👟</span>
            <span>歩数・距離・寄り道</span>
          </div>
          <strong className="summary-value summary-value--compact">
            {summary.totalSteps.toLocaleString()} 歩
          </strong>
          <div className="summary-meta">
            {summary.distanceKm} km / {summary.durationMinutes} 分 ・{" "}
            <span aria-hidden="true">📍 </span>寄り道 {summary.detourCount} 件
          </div>
        </div>
      </section>

      <QuickPickPanel
        items={quickPicks}
        walks={activeWalks}
        defaultTargetWalkId={primaryTargetWalk?.id ?? DRAFT_WALK_TARGET_ID}
        sectionRef={quickPickSectionRef}
        focusTrigger={quickPickFocusTrigger}
        onQuickAdd={handleQuickPickAdd}
        onConfirm={handleQuickPickConfirm}
        onDelete={handleQuickPickDelete}
      />

      <section
        ref={rewardsSectionRef}
        className="section-block"
        aria-label="ご褒美換算パターン"
      >
        <div className="section-header">
          <h2
            ref={rewardsHeadingRef}
            tabIndex={-1}
            className="section-title"
          >
            <span aria-hidden="true">🎁</span>
            <span>ご褒美換算パターン</span>
          </h2>
          <div className="filter-pills" role="group" aria-label="パターン絞り込み">
            {(["all", "instant", "accumulate", "distance_linked"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPatternFilter(p)}
                className={`filter-pill${patternFilter === p ? " is-active" : ""}`}
                aria-pressed={patternFilter === p}
              >
                <span aria-hidden="true">
                  {p === "all" ? "✨ " : `${PATTERN_ICONS[p]} `}
                </span>
                {p === "all" ? "すべて" : PATTERN_LABELS[p]}
              </button>
            ))}
          </div>
        </div>

        {primaryTargetWalk && (
          <form onSubmit={handleApplyLiveRewardSpend} className="live-reward-bar">
            <div className="live-reward-bar-info">
              <label htmlFor={quickRewardAmountId} className="live-reward-bar-title">
                <span aria-hidden="true">🍰</span>
                <span>ご褒美支出を今すぐ記録（換算カードとリアルタイム連動）</span>
              </label>
              <span className="live-reward-bar-target">
                反映先：{primaryTargetWalk.date}「{primaryTargetWalk.title}」
              </span>
            </div>
            <div className="live-reward-bar-controls">
              <div className="quick-amount-chips" role="group" aria-label="よく使うご褒美金額">
                {[300, 500, 800, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`quick-chip${Number(liveRewardAmount) === preset ? " is-active" : ""}`}
                    onClick={() => setLiveRewardAmount(String(preset))}
                  >
                    {preset.toLocaleString()}円
                  </button>
                ))}
              </div>
              <div className="live-reward-input-group">
                <input
                  id={quickRewardAmountId}
                  type="number"
                  min={1}
                  step={10}
                  value={liveRewardAmount}
                  onChange={(e) => setLiveRewardAmount(e.target.value)}
                  className="live-reward-input"
                  aria-label="ご褒美に使った金額（円）"
                />
                <span className="live-reward-unit">円</span>
                <button type="submit" className="reward-action-button">
                  使った分を反映
                </button>
              </div>
            </div>
            {liveBalanceMessage && (
              <p className="live-reward-feedback" role="status" aria-live="polite">
                {liveBalanceMessage}
              </p>
            )}
          </form>
        )}

        <div className="rules-grid">
          {evaluatedRules.map(({ rule, displayValue, integerUnits, remainderToNext }) => {
            const maxStep = rule.unitAmount > 0 ? rule.unitAmount : 1;
            const currentStep = Math.max(0, Math.min(maxStep, maxStep - remainderToNext));
            const progressPct = Math.round((currentStep / maxStep) * 100);
            const nextUnitLabel = rule.basis === "fare" ? "円" : "km";

            return (
              <article key={rule.id} className={`rule-card rule-card--${rule.pattern}`}>
                <div className="rule-card-top">
                  <span className="rule-badge">
                    <span aria-hidden="true">{PATTERN_ICONS[rule.pattern]}</span>
                    <span>{PATTERN_LABELS[rule.pattern]}</span>
                  </span>
                  {integerUnits > 0 && (
                    <span className="rule-achieved-tag">{integerUnits} 達成!</span>
                  )}
                </div>

                <div className="rule-name">{rule.name}</div>

                <div className="rule-value-row">
                  <span className="rule-value">{displayValue}</span>
                  <span className="rule-unit">{rule.unitLabel}</span>
                </div>

                <div className="rule-progress-wrap">
                  <progress
                    className="rule-progress"
                    max={maxStep}
                    value={currentStep}
                    aria-label={`${rule.name}の次の1単位までの進捗（${progressPct}%）`}
                  />
                  <div className="rule-next">
                    次の1単位まであと{" "}
                    <strong>
                      {remainderToNext} {nextUnitLabel}
                    </strong>{" "}
                    （{progressPct}%）
                  </div>
                </div>

                <p className="rule-description">{rule.description}</p>
              </article>
            );
          })}
        </div>
      </section>

      <WalkMap
        activeTrack={activeTrack}
        selectedWalkTrack={primaryTargetWalk?.trackPoints ?? []}
        selectedWalkTitle={primaryTargetWalk?.title}
        farePerKmYen={settings.farePerKmYen}
        onChangeActiveTrack={setActiveTrack}
        onApplyDistanceToForm={handleApplyMapDistanceToForm}
        onCurrentLocationChange={setCurrentLocation}
      />

      <QuestsSyncPanel
        mode={mode}
        targetWalks={targetWalks}
        primaryWalk={primaryTargetWalk}
        allWalks={activeWalks}
        rules={rules}
        summary={summary}
        farePerKmYen={settings.farePerKmYen}
        onFarePerKmChange={handleFarePerKmChange}
        draftQuestHandoff={draftQuestHandoff}
        importFeedback={importFeedback}
        onDismissImportFeedback={() => setImportFeedback(null)}
        onFocusWalk={(walkId, opts) => {
          void handleFocusWalk(walkId, opts);
        }}
        onFocusRewards={() => {
          void handleFocusRewards();
        }}
        onImportAsNewWalk={handleImportQuestAsWalk}
        onImportBatch={handleImportQuestBatch}
        onAttachToWalk={handleAttachQuestToWalk}
        onApplyToDraft={handleApplyQuestToDraft}
        onDetachFromWalk={handleDetachQuestFromWalk}
      />

      <WalkChart
        walks={activeWalks}
        selectedWalkId={selectedWalkId}
        onSelectWalk={handleSelectWalkFromChart}
        onLoadSample={isSampleMode ? undefined : handleEnterSampleMode}
      />

      <section
        ref={walkFormSectionRef}
        className="panel-card"
        aria-label="ウォーク記録を追加"
      >
        <h2 className="section-title">
          <span aria-hidden="true">✍️</span>
          <span>さんぽ記録を追加</span>
        </h2>
        <form onSubmit={handleAddWalk} className="walk-form">
          <label className="walk-field">
            <span className="walk-field-label">タイトル</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="walk-field">
            <span className="walk-field-label">距離（km）</span>
            <input
              type="number"
              step="0.1"
              min={0}
              value={distanceKm}
              onChange={(e) => handleDistanceChange(Number(e.target.value))}
            />
          </label>
          <div className="walk-field">
            <div className="walk-field-label walk-field-label--with-action">
              <label htmlFor={plannedFareInputId}>想定運賃（円）</label>
              {isPlannedFareManual ? (
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={handleResetPlannedFareEstimate}
                >
                  自動計算に戻す（{draftEstimatedFareYen.toLocaleString()}円）
                </button>
              ) : (
                <span className="auto-draft-tag">距離から自動計算</span>
              )}
            </div>
            <input
              id={plannedFareInputId}
              type="number"
              min={0}
              value={plannedFareYen}
              onChange={(e) => handlePlannedFareChange(Number(e.target.value))}
            />
          </div>
          <label className="walk-field" htmlFor={fareRateInputId}>
            <span className="walk-field-label">1kmあたり換算単価（円/km）</span>
            <input
              id={fareRateInputId}
              type="number"
              min={1}
              max={2000}
              step={5}
              value={settings.farePerKmYen}
              onChange={(e) => handleFarePerKmChange(Number(e.target.value))}
            />
          </label>
          <label className="walk-field">
            <span className="walk-field-label">実支払運賃（円）</span>
            <input
              type="number"
              min={0}
              value={actualFareYen}
              onChange={(e) => setActualFareYen(Number(e.target.value))}
            />
          </label>
          <label className="walk-field">
            <span className="walk-field-label">補給：水分・飴・グミ（円）</span>
            <input
              type="number"
              min={0}
              value={sustenanceCostYen}
              onChange={(e) => setSustenanceCostYen(Number(e.target.value))}
            />
          </label>
          <label className="walk-field">
            <span className="walk-field-label">ご褒美支出（円）</span>
            <input
              type="number"
              min={0}
              value={rewardSpentYen}
              onChange={(e) => setRewardSpentYen(Number(e.target.value))}
            />
          </label>
          <div className="walk-field">
            <div className="walk-field-label walk-field-label--with-action">
              <label htmlFor={stepsInputId}>歩数（歩）</label>
              {isStepsManual && (
                <button
                  type="button"
                  className="inline-reset-link"
                  onClick={handleResetStepsEstimate}
                >
                  目安に戻す
                </button>
              )}
            </div>
            <input
              id={stepsInputId}
              type="number"
              min={0}
              step={100}
              value={steps}
              aria-describedby={stepsHintId}
              onChange={(e) => handleStepsChange(Number(e.target.value))}
            />
          </div>
          <label className="walk-field">
            <span className="walk-field-label">時間（分）</span>
            <input
              type="number"
              min={0}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
            />
          </label>
          <label className="walk-field">
            <span className="walk-field-label">寄り道・発見数</span>
            <input
              type="number"
              min={0}
              value={detourCount}
              onChange={(e) => setDetourCount(Number(e.target.value))}
            />
          </label>
          <div className="walk-form-submit">
            <button type="submit" className="primary-button">
              <span aria-hidden="true">＋ </span>記録を追加する
            </button>
            <div className="form-hint-group">
              <span className="form-draft-preview">
                浮いた交通費の下書き目安：<strong>{draftSavedFareYen.toLocaleString()} 円</strong>
                （想定 {Number(plannedFareYen || 0).toLocaleString()}円 − 実支払{" "}
                {Number(actualFareYen || 0).toLocaleString()}円）
              </span>
              <span id={stepsHintId} className="form-hint">
                ※ 想定運賃（1km ≈ {settings.farePerKmYen}円）と歩数（1km ≈ 1,400歩）は距離から自動下書きされ、手入力で微調整できます。
              </span>
            </div>
          </div>
        </form>
      </section>

      <section className="section-block" aria-label="記録一覧">
        <div className="section-header">
          <h2 className="section-title">
            <span aria-hidden="true">🗺️</span>
            <span>
              {isSampleMode ? "サンプルのおさんぽログ" : "おさんぽログ"}（{activeWalks.length} 件）
            </span>
          </h2>
        </div>

        {activeWalks.length === 0 ? (
          <div className="empty-state">
            <p style={{ margin: "0 0 12px" }}>
              {isSampleMode
                ? "サンプルをすべて削除しました。自分の記録に戻るか、もう一度サンプルを読み込めます。"
                : "まだ記録がありません。上のフォームからさんぽを記録するか、サンプルデータで動きを試せます。"}
            </p>
            <button
              type="button"
              onClick={isSampleMode ? handleExitSampleMode : handleEnterSampleMode}
              className="secondary-button"
            >
              {isSampleMode ? "自分の記録に戻る" : "サンプルを見る"}
            </button>
          </div>
        ) : (
          <ul className="walk-log-list">
            {activeWalks.map((w) => {
              const saved = Math.max(0, w.plannedFareYen - w.actualFareYen);
              const isSelected = mode === "single" && w.id === selectedWalkId;
              const isEditing = editingWalkId === w.id;
              const editPanelId = `walk-edit-${w.id}`;
              const walkMemo = w.memo?.trim() || w.questHandoff?.memo?.trim() || "";
              const isFromQuests =
                w.sourceApp === "sanpo-quests" || Boolean(w.questHandoff);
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
                  <div className="walk-log-row">
                    <div className="walk-log-main">
                      <div className="walk-log-head">
                        <span className="walk-date-chip">{w.date}</span>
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
                        {isFromQuests && (
                          <span className="walk-source-chip">
                            <span aria-hidden="true">🧭</span>
                            <span>sanpo-quests 取込</span>
                          </span>
                        )}
                        {w.needsCostReview && (
                          <span className="walk-review-badge">
                            金額は目安・あとから編集OK
                          </span>
                        )}
                      </div>
                      {walkMemo && (
                        <p className="walk-log-memo">{walkMemo}</p>
                      )}
                      <div className="walk-log-metrics">
                        <span className="metric-chip">
                          <span aria-hidden="true">🚃</span>
                          <span>
                            浮いた運賃 {saved.toLocaleString()}円
                            {w.needsCostReview ? "（目安）" : ""}
                          </span>
                        </span>
                        <span className="metric-chip">
                          <span aria-hidden="true">💧</span>
                          <span>補給 {w.sustenanceCostYen.toLocaleString()}円</span>
                        </span>
                        {w.rewardSpentYen > 0 && (
                          <span className="metric-chip">
                            <span aria-hidden="true">🍰</span>
                            <span>ご褒美 {w.rewardSpentYen.toLocaleString()}円</span>
                          </span>
                        )}
                        <span className="metric-chip">
                          <span aria-hidden="true">👣</span>
                          <span>{w.steps.toLocaleString()} 歩</span>
                        </span>
                        <span className="metric-chip">
                          <span aria-hidden="true">👟</span>
                          <span>{w.distanceKm} km</span>
                        </span>
                        {w.durationMinutes > 0 && (
                          <span className="metric-chip">
                            <span aria-hidden="true">⏱️</span>
                            <span>{w.durationMinutes} 分</span>
                          </span>
                        )}
                        <span className="metric-chip">
                          <span aria-hidden="true">📍</span>
                          <span>寄り道 {w.detourCount}件</span>
                        </span>
                        {(w.trackPoints?.length ?? 0) >= 2 && (
                          <span className="metric-chip">
                            <span aria-hidden="true">🗺️</span>
                            <span>経路 {w.trackPoints?.length}点</span>
                          </span>
                        )}
                        {w.questHandoff && (
                          <span className="metric-chip metric-chip--quest">
                            <span aria-hidden="true">🧭</span>
                            <span>Quests {w.questHandoff.totalScore}pt</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="walk-log-actions">
                      <button
                        type="button"
                        aria-expanded={isEditing}
                        aria-controls={editPanelId}
                        onClick={() =>
                          setEditingWalkId((curr) => (curr === w.id ? null : w.id))
                        }
                        className={
                          w.needsCostReview
                            ? "edit-review-button"
                            : "secondary-button walk-edit-toggle-button"
                        }
                      >
                        <span aria-hidden="true">✏️ </span>
                        {isEditing
                          ? "編集を閉じる"
                          : w.needsCostReview
                            ? "金額を書き込む"
                            : "金額・内訳を編集"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleIncrementDetour(w.id)}
                        className="detour-button"
                      >
                        <span aria-hidden="true">✨ </span>寄り道 +1
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteWalk(w)}
                        aria-label={`${w.date} ${w.title} を削除`}
                        className="delete-outline-button"
                      >
                        削除
                      </button>
                    </div>
                  </div>
                  {isEditing && (
                    <WalkEditForm
                      walk={w}
                      farePerKmYen={settings.farePerKmYen}
                      panelId={editPanelId}
                      onSave={handleUpdateWalk}
                      onQuickConfirmEstimate={handleQuickConfirmEstimate}
                      onCancel={() => setEditingWalkId(null)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <footer className="app-footer">
        保存先：ブラウザ内ストレージ（<code>localStorage</code>）
      </footer>

      <dialog
        ref={confirmDialogRef}
        aria-labelledby={confirmDialogTitleId}
        onClose={handleConfirmDialogClose}
      >
        <h2 id={confirmDialogTitleId} className="confirm-dialog-title">
          記録を削除しますか？
        </h2>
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
    </main>
  );
}
