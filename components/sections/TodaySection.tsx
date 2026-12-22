"use client";

import { readTextFile } from "@/lib/csv";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { aggregateRecords } from "@/lib/aggregate";
import { db, uid } from "@/lib/db";
import { useHomeFilteredMasterTasks } from "@/lib/homeMode";
import {
  deleteMasterTask,
  findOrCreateMasterTask,
  mergeMasterTasks,
  normalizeMasterKey,
  recomputeEstimateFromRecords,
  renameMasterTask,
  restoreDeletedMasterTask,
  undoRenameMasterTask,
  type DeletedMaster,
  type MasterRenameUndo,
} from "@/lib/master";
import { collectMethodSuggestions } from "@/lib/method";
import {
  adjustStopTimeForBreaks,
  breakRangeKey,
  findBreakRangeAt,
  parseBreakRanges,
  timeToMsOfDay,
} from "@/lib/breaks";
import { useDraftSetting, useSetting, useSettingsLoaded, DEFAULT_WORK_START, DEFAULT_WORK_END } from "@/lib/settings";
import { cardOverrunClass, emphasisTextClass, getRiskTier, overrunLabel, useVisualMode } from "@/lib/theme";
import {
  baseAccumulatedMs,
  computePredictedSecondsByTaskId,
  computeRemainingEstimatedSeconds,
  computeRunningOverrunTaskIds,
  addProvisionalTaskIfIdle,
  cleanupZeroLengthProvisionals,
  findMergeTargetRecord,
  taskEndEdge,
  taskStartEdge,
  finishDailyTask,
  importScheduleRows,
  segmentsAccumulatedMs,
  updateRecordBoundsAfterEdit,
  pauseDailyTask,
  enforceSingleRunning,
  UNDO_FINISH_STALE_MESSAGE,
  type FinishDailyTaskOptions,
} from "@/lib/tasks";
import { useRunningTaskStrip } from "@/lib/runningStrip";
import { parseScheduleCsv, scheduleCsvTemplate } from "@/lib/scheduleCsv";
import { DEFAULT_IMPORT_DAYS, parseIcsToScheduleRows } from "@/lib/icsImport";
import { downloadTextFile } from "@/lib/report";
import { computeStreakDays } from "@/lib/streak";
import { computeSuggestedTask } from "@/lib/suggest";
import { computeNextTaskPick } from "@/lib/nextTaskPick";
import { CONDITION_LEVELS, dominantConditionLevel, computeProductivityByCondition } from "@/lib/condition";
import { buildWorkContextSources, dailyTaskLinksOf, workNameWithContext, type DailyTaskLinks } from "@/lib/workContext";
import { computeWeekdayAverages } from "@/lib/weekday";
import { computeUntrackedGapSeconds } from "@/lib/gap";
import { computeProductivityByWeather } from "@/lib/weather";
import { fireConfetti } from "@/lib/confetti";
import { useAutomationLock } from "@/components/sections/today/useAutomationLock";
import { findDueScheduledTasks, findProvisionalStart, inactivityCutoff, isReplacedByTemplate, templateItemsToCreate } from "@/lib/automation";

import { createSpeechRecognition, parseVoiceCommand, speak } from "@/lib/voice";
import { isStageDone, openStageTitles } from "@/lib/projectStage";
import { setProjectCompleted } from "@/lib/projects";
import { completeTodoWithUndoToast } from "@/lib/progressActions";
import { computeAutoAllocation, type AutoAllocationResult } from "@/lib/allocate";
import {
  formatClock,
  formatMsClock,
  jsWeekdayToApp,
  todayStr,
  shiftDateStr,
  formatHms,
} from "@/lib/time";
import { getNotificationPermission, notify, requestNotificationPermission } from "@/lib/notifications";
import type {
  BreakRange,
  DailyTask,
  GeoPlace,
  MasterTask,
  ProjectItem,
  TemplateItem,
  TimeSegment,
  Weekday,
  WorkRecord,
} from "@/lib/types";
import { WEEKDAY_LABELS } from "@/lib/types";
import { showUndoToast } from "@/lib/toast";
import { applyCarryOver } from "@/lib/carryOver";
import { MINI_COMMAND_EVENT, type MiniCommand } from "@/lib/miniCommands";
import { confirmDialog } from "@/components/ui/ConfirmDialog";
import { buzz } from "@/lib/haptics";
import { usePanelUsage } from "@/lib/panelUsage";
import { openQuickCapture } from "@/lib/quickCapture";
import { openHistory, openSearch } from "@/lib/globalPanels";

import ConditionGlyph from "@/components/ui/ConditionGlyph";
import AddTaskDialog from "@/components/sections/AddTaskDialog";
import AddTimeDialog from "@/components/sections/AddTimeDialog";
import EditTaskDialog, { type TaskEditResult } from "@/components/sections/EditTaskDialog";
import CompletedTasksGantt from "@/components/sections/CompletedTasksGantt";
import DeleteCompletedTaskDialog from "@/components/sections/DeleteCompletedTaskDialog";
import ManualFinishDialog from "@/components/sections/ManualFinishDialog";
import FinishAtDialog from "@/components/sections/FinishAtDialog";
import ProvisionalTaskCard, { type ProvisionalSecondHalf, type ProvisionalTarget } from "@/components/sections/ProvisionalTaskCard";
import {
  appendSegmentsKeepingRecorded,
  closeSegmentsAt,
  closedSegmentsMs,
  mergeDoneDailyTasks,
  provisionalCarry,
  splitDoneDailyTask,
  splitSegmentsAt,
  undoDoneTaskEdit,
  type SplitSecondPart,
} from "@/lib/provisionalSplit";
import { deleteFromTrash, isTrashItemGone, putInTrash, TRASH_ALREADY_RESTORED_MESSAGE } from "@/lib/trash";
import { MergeDoneTaskDialog, SplitDoneTaskDialog } from "@/components/sections/today/DoneTaskSplitMerge";
import { closedMs, retimeSegments } from "@/lib/segmentEdit";
import UnifiedBoardSection from "@/components/sections/UnifiedBoardSection";
import TodayStatusPanel from "@/components/sections/TodayStatusPanel";
import DailyChallengePanel from "@/components/DailyChallengePanel";
import ChorePanel from "@/components/sections/today/ChorePanel";
import WeeklySummaryCard from "@/components/sections/today/WeeklySummaryCard";
import { DayRing, HourglassPanel, NextScheduleBar, PlanActualPanel } from "@/components/viz/TodayViz";
import { durationRanges } from "@/lib/visuals";
import TodayHintPanel from "@/components/TodayHintPanel";
import BackupNudge from "@/components/BackupNudge";
import TodayMemoPanel from "@/components/TodayMemoPanel";
import TodayHandoffPanel from "@/components/TodayHandoffPanel";
import TomorrowDraftModal from "@/components/TomorrowDraftModal";
import TimeboxModal from "@/components/TimeboxModal";
import Modal from "@/components/ui/Modal";
import Icon, { IconLabel } from "@/components/ui/Icon";
import EmptyArt from "@/components/ui/EmptyArt";
import TimeboxBand from "@/components/sections/today/TimeboxBand";
import { extendTimebox, findEndedTimeboxes, timeboxesOf } from "@/lib/timebox";
import { playChime } from "@/lib/chime";
import DayPlanModal from "@/components/DayPlanModal";
import {
  ConditionStartDialog,
  OverrunPromptDialog,
  ProvisionalConflictDialog,
  RestartChoiceDialog,
  RunningConflictDialog,
  TemplateConfirmDialog,
} from "@/components/sections/today/ChoiceDialogs";
import DueDetailDialog from "@/components/sections/today/DueDetailDialog";
import BulkAddToTodayDialog, { type BulkAddItem } from "@/components/sections/todo/BulkAddToTodayDialog";
import { addTodosToToday, undoAddTodosToToday } from "@/lib/todoToday";
import LinkedCompletionDialog, {
  ProjectCascadeDialog,
  type LinkedCompletionConfirm,
  type ProjectCascade,
} from "@/components/sections/today/LinkedCompletionDialog";
import SecondaryProjectsDialog from "@/components/sections/today/SecondaryProjectsDialog";
import TaskCard, { type TaskCardContext } from "@/components/sections/today/TaskCard";
import TodayToolbar, { shortDateLabel } from "@/components/sections/today/TodayToolbar";
import { useGeoArrivalWatch, useGeoMovementWatch, useWakeLock } from "@/components/sections/today/useLocationWatch";
import { useTodayNotifications } from "@/components/sections/today/useTodayNotifications";
import { useWeatherWatch } from "@/components/sections/today/useWeatherWatch";
import AutoAllocatePanel, { type AutoAllocateMode } from "@/components/sections/today/AutoAllocatePanel";
import {
  formatCrossingDateTime,
  GeoArrivalStatus,
  GeoTrackingStatus,
  WeatherStatus,
} from "@/components/sections/today/AutomationStatus";
import EndOfDayReflectionModal from "@/components/EndOfDayReflectionModal";
import BreakChecklistDialog from "@/components/sections/BreakChecklistDialog";
import BreakAssignDialog from "@/components/sections/BreakAssignDialog";
import BottomTabBar, { type TabBarStyle } from "@/components/ui/BottomTabBar";
import { QuickStampButton, QuickStampPanel, QuickStampSheet } from "@/components/sections/today/QuickStamp";
import { CallingCardPanel, PersonaStatsPanel } from "@/components/sections/today/PersonaPanels";
import { addQuickStamp } from "@/lib/quickStamp";
import { TODAY_ACTION_EVENT } from "@/lib/todayActions";
import type { QuickStamp, TodoTask } from "@/lib/types";
import AkariOnePage, { AKARI_PROVISIONAL_ANCHOR, AkariLayoutSwitch } from "@/components/akari/AkariOnePage";
import { useAkariLayout } from "@/components/akari/useAkariLayout";

const OVERRUN_REPROMPT_MS = 20 * 60 * 1000;
// 過去の日のカードに渡す、空の計測状態(毎回作り直すと完了カードの描き直しを省けないので固定する)
const EMPTY_IDS = new Set<string>();
const EMPTY_SECONDS = new Map<string, number>();
// 灯りの書記の下書きに渡す空の一覧(読み込み中に毎回作り直して下書きを作り直さないよう固定する)
const EMPTY_RECORDS: WorkRecord[] = [];
const EMPTY_TODOS: TodoTask[] = [];
const EMPTY_MASTERS: MasterTask[] = [];

// 最後に操作した時刻を、同じアプリを開いているほかの窓と共有するためのキー(放置検知に使う)
const ACTIVITY_KEY = "koutei.lastActivityAt";
/** この窓とほかの窓のうち、一番新しい操作の時刻 */
function lastActivityAt(own: number): number {
  try {
    const shared = Number(localStorage.getItem(ACTIVITY_KEY));
    return Number.isFinite(shared) ? Math.max(own, shared) : own;
  } catch {
    return own;
  }
}

export default function TodaySection({
  onOpenTodoDetail,
  onOpenProjectEdit,
  onOpenMemo,
  onOpenTodoTab,
  background = false,
}: {
  onOpenTodoDetail: (taskId: string) => void;
  onOpenProjectEdit: (projectId: string) => void;
  onOpenMemo?: () => void;
  onOpenTodoTab?: () => void;
  /**
   * 画面には出さず裏で動かしている時はtrue。予定の時刻の自動開始・時間割の終わり・休憩の強制停止・
   * 未計測の自動計測・位置情報・通知は、この画面の中にあるため、他のタブを見ている間や本日の作業を
   * 独自の画面に差し替えるモードでも止まらないよう、app/page.tsxが常に裏で置いておく
   */
  background?: boolean;
}) {
  const date = todayStr();
  // 構造化されたタスクとは別の、自由記述の日次ジャーナル。日付ごとに保存する
  const [dailyJournal, setDailyJournal] = useDraftSetting(`journal.daily.${date}`, "");
  const [now, setNow] = useState(() => Date.now());
  // テンプレートは月〜金だけ。土日は月曜を選んだ状態で始め、画面に「月曜のテンプレートを使います」と出す
  // (黙って月曜を使うのではなく、選んでいる曜日が見えるようにする)
  const [weekday, setWeekday] = useState<Weekday | null>(() => jsWeekdayToApp(new Date()) ?? 1);
  // この画面は裏で動き続けて日をまたぐことがあるので、日付が変わったらテンプレートの曜日も今日に合わせ直す
  useEffect(() => {
    setWeekday(jsWeekdayToApp(new Date()) ?? 1);
  }, [date]);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [scheduleImportErrors, setScheduleImportErrors] = useState<string[]>([]);
  const [scheduleImportResult, setScheduleImportResult] = useState("");
  const [notifPermission, setNotifPermission] = useState<string>("default");
  const [overrunTask, setOverrunTask] = useState<DailyTask | null>(null);
  // 案件の段階・案件(段階なし直付け)・ToDoのいずれかに紐づく作業を完了させた際、
  // その紐づく先も完了とみなせるかまとめて確認するキュー。1件の作業完了で複数の
  // 確認が該当する場合(例: 案件のToDoから反映された段階作業)も、一度に全部出さず
  // 順番に1つずつ確認する
  const [confirmQueue, setConfirmQueue] = useState<LinkedCompletionConfirm[]>([]);
  const activeConfirm = confirmQueue[0] ?? null;
  function advanceConfirmQueue() {
    setConfirmQueue((q) => q.slice(1));
  }
  const [editingTask, setEditingTask] = useState<DailyTask | null>(null);
  const [deletingCompletedTask, setDeletingCompletedTask] = useState<DailyTask | null>(null);
  // 兼務・並行作業向けに、主案件(projectId)以外の追加の案件タグを付ける小さなモーダルの対象タスク
  const [secondaryProjectsTask, setSecondaryProjectsTask] = useState<DailyTask | null>(null);
  const [manualFinishTask, setManualFinishTaskTarget] = useState<DailyTask | null>(null);
  const [finishAtTask, setFinishAtTask] = useState<DailyTask | null>(null);
  const [addTimeTask, setAddTimeTask] = useState<DailyTask | null>(null);
  const [conditionEditTaskId, setConditionEditTaskId] = useState<string | null>(null);
  // 当日最初の作業を開始する直前に体調を選ばせるための保留アクション。
  // nullでなければ「体調を記録してから開始しますか」モーダルを表示する
  const [pendingConditionStart, setPendingConditionStart] = useState<(() => void | Promise<void>) | null>(null);
  // 予定インポートの自動開始時刻になった際、既に計測中の作業があった場合に
  // 強制的に差し込まず、停止して開始するか確認するための保留状態
  const [scheduleConflict, setScheduleConflict] = useState<{ task: DailyTask; runningTasks: DailyTask[] } | null>(null);
  const [voiceEnabledStr] = useSetting("today.voiceEnabled", "false");
  const voiceEnabled = voiceEnabledStr === "true";
  const [showScheduleCsvToolsStr] = useSetting("csvTools.today", "true");
  const showScheduleCsvTools = showScheduleCsvToolsStr === "true";
  const [handsFreeModeStr] = useSetting("today.handsFreeEnabled", "false");
  const handsFreeMode = handsFreeModeStr === "true";
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceUnsupported, setVoiceUnsupported] = useState(false);
  const voiceRecognitionRef = useRef<ReturnType<typeof createSpeechRecognition>>(null);
  // ハンズフリーモード中かどうか。stateではなくrefで持つのは、onend/リトライのコールバック
  // からタイミングよく最新値を読みたいため(stateだとクロージャが古い値を掴む恐れがある)
  const handsFreeActiveRef = useRef(false);
  const [pendingQuickSlot, setPendingQuickSlot] = useState<number | null>(null);
  // 打刻(📍)。押した直後だけ一言入力を出す
  const [quickStampButtonStr] = useSetting("today.quickStampButton", "true");
  const [justStamped, setJustStamped] = useState<QuickStamp | null>(null);
  const closeStampSheet = useCallback(() => setJustStamped(null), []);
  async function stampNow() {
    setJustStamped(await addQuickStamp());
  }
  const [quickActionMessage, setQuickActionMessage] = useState<string | null>(null);
  const [quickStartEnabledStr] = useSetting("today.quickStartEnabled", "true");
  const quickStartEnabled = quickStartEnabledStr === "true";
  const [standardWorkStart] = useSetting("today.standardWorkStart", DEFAULT_WORK_START);
  const [standardWorkEnd] = useSetting("today.standardWorkEnd", DEFAULT_WORK_END);
  // 自動配分: 残業務時間内に未完了作業(予測)を収めるための目標ペースを自動計算する機能。
  // 「オフ」「ライブ（常に再計算）」「手動（ボタンを押した時だけ計算）」を切り替えられる
  const [autoAllocateMode, setAutoAllocateMode] = useSetting("today.autoAllocateMode", "off");
  const [showStatusPanelStr] = useSetting("today.showStatusPanel", "true");
  const showStatusPanel = showStatusPanelStr === "true";
  const [showAutoAllocateStr] = useSetting("today.showAutoAllocate", "true");
  const showAutoAllocate = showAutoAllocateStr === "true";
  // オフのまま「自動配分を使う…」を押して切り替えの枠を開いたか(この画面の間だけ)
  const [autoAllocateOpened, setAutoAllocateOpened] = useState(false);
  // 「通知を許可」の案内を「今はしない」で閉じたか
  const [notifyAskDismissedStr, setNotifyAskDismissedStr] = useSetting("today.notifyAskDismissed", "false");
  const [showSuggestedTaskStr] = useSetting("today.showSuggestedTask", "true");
  const showSuggestedTask = showSuggestedTaskStr === "true";
  const [showNextMovePickStr] = useSetting("today.showNextMovePick", "true");
  const showNextMovePick = showNextMovePickStr === "true";
  const [showDailyChallengeStr] = useSetting("today.showDailyChallenge", "true");
  const showDailyChallenge = showDailyChallengeStr === "true";
  // 作業リストの下にまとめた「そのほかの表示」を畳んでいるか
  const [extrasCollapsedStr, setExtrasCollapsedStr] = useSetting("today.collapseExtras", "false");
  const extrasCollapsed = extrasCollapsedStr === "true";
  const [favoritesCollapsedStr, setFavoritesCollapsedStr] = useSetting("today.collapseFavorites", "false");
  const favoritesCollapsed = favoritesCollapsedStr === "true";
  const { va11hallaMode, themedMode, wordingThemedMode } = useVisualMode();
  // 森の新しい形「灯りの書記」。実行中の中身を一頁にし、「まだこの作業中ですか?」の窓は止め忘れの下書きに任せる
  const { akari: akariLayout } = useAkariLayout();
  const [manualAllocation, setManualAllocation] = useState<AutoAllocationResult | null>(null);
  const [manualAllocationAt, setManualAllocationAt] = useState<number | null>(null);
  const [pendingStart, setPendingStart] = useState<
    { category: string; name: string; estimatedSeconds: number; masterTaskId: string | undefined; links?: DailyTaskLinks & Pick<DailyTask, "hasPlan"> } | null
  >(null);
  // 完了済みの作業を再開する際、「続きから開始」か「新しく開始」かを選ばせるための対象タスク
  const [restartChoice, setRestartChoice] = useState<DailyTask | null>(null);
  // 「続きから開始」を選んだ際に未計測(仮計測)が計測中だった場合、合算/破棄の判断を仰ぐための対象タスク
  const [pendingContinue, setPendingContinue] = useState<DailyTask | null>(null);
  const [thresholdMinutesStr] = useSetting("today.untrackedThresholdMinutes", "5");
  // "0" は「無操作を検知し次第すぐ開始」を意味する有効な値なので、falsyでも5分にフォールバックしない
  const thresholdMinutesNum = Number(thresholdMinutesStr);
  const thresholdMinutes = Number.isFinite(thresholdMinutesNum) ? Math.max(0, thresholdMinutesNum) : 5;
  const [provisionalEnabledStr] = useSetting("today.provisionalEnabled", "false");
  const provisionalEnabled = provisionalEnabledStr === "true";
  const [provisionalNotifyEnabledStr] = useSetting("today.provisionalNotifyEnabled", "true");
  const provisionalNotifyEnabled = provisionalNotifyEnabledStr === "true";
  const [breakRangesStr] = useSetting("today.provisionalBreakRanges", "[]");
  const breakRanges = useMemo(() => parseBreakRanges(breakRangesStr), [breakRangesStr]);
  // 強制ストップ対象の休憩帯。該当時刻になると計測中の作業を一時停止し、休憩扱いにする
  const forceStopBreakRanges = useMemo(() => breakRanges.filter((r) => r.forceStop), [breakRanges]);
  const activeForceStopRange = useMemo(
    () => findBreakRangeAt(now, date, forceStopBreakRanges),
    [now, date, forceStopBreakRanges]
  );
  // 本日、強制ストップ済みの休憩帯のキー一覧。1つの休憩帯につき1回だけ強制停止を行うためのガード
  const [breakStopHandledStr] = useSetting(`today.breakStopHandled.${date}`, "[]");
  const breakStopHandled = useMemo<Set<string>>(() => {
    try {
      const parsed = JSON.parse(breakStopHandledStr);
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }, [breakStopHandledStr]);
  const [breakChecklistRange, setBreakChecklistRange] = useState<BreakRange | null>(null);
  const [breakAssignRange, setBreakAssignRange] = useState<BreakRange | null>(null);
  // 本日すでに始まっている強制ストップ休憩帯。移動・ミーティングなどで実際には
  // 作業していた場合に、後から作業へ割り当てられるようにする一覧表示に使う
  const startedForceStopRanges = useMemo(
    () => forceStopBreakRanges.filter((r) => timeToMsOfDay(date, r.start) <= now),
    [forceStopBreakRanges, date, now]
  );
  const provisionalNotifiedAtRef = useRef<number | null>(null);
  const [emphasizeRunningStr] = useSetting("today.emphasizeRunning", "false");
  const emphasizeRunning = emphasizeRunningStr === "true";
  const [tabBarStyle] = useSetting("ui.bottomTabBarStyle", "pill");
  const [tabBarAdaptiveEmphasisStr] = useSetting("ui.bottomTabBarAdaptiveEmphasis", "false");
  const tabBarAdaptiveEmphasis = tabBarAdaptiveEmphasisStr === "true";
  const [tabBarProgressStripStr] = useSetting("today.tabBarProgressStrip", "false");
  const tabBarProgressStrip = tabBarProgressStripStr === "true";
  const [provisionalIdleHoursStr] = useSetting("today.provisionalIdleThresholdHours", "3");
  const provisionalIdleMs = Math.max(0.5, Number(provisionalIdleHoursStr) || 3) * 3600000;
  const [geoTrackingEnabledStr] = useSetting("today.geoTrackingEnabled", "false");
  const geoTrackingEnabled = geoTrackingEnabledStr === "true";
  const [geoDistanceThresholdStr] = useSetting("today.geoDistanceThresholdMeters", "200");
  const geoDistanceThresholdMeters = Math.max(10, Number(geoDistanceThresholdStr) || 200);
  const [geoCategorySetting] = useSetting("today.geoCategory", "移動");
  const [geoTaskNameSetting] = useSetting("today.geoTaskName", "移動");
  const [geoStillMinutesStr] = useSetting("today.geoStillMinutes", "10");
  const geoStillMs = Math.max(1, Number(geoStillMinutesStr) || 10) * 60000;
  const geoFinishInFlightRef = useRef(false);
  // 位置情報: 登録地点への到着検知(自動開始)。移動検知(仮計測)とは別の独立した機能
  const [geoArrivalEnabledStr] = useSetting("today.geoArrivalEnabled", "false");
  const geoArrivalEnabled = geoArrivalEnabledStr === "true";
  const geoPlaces = useLiveQuery(() => db.geoPlaces.toArray(), []);
  // 未着手(pending)の作業カードのドラッグ&ドロップ並べ替え用。計測中・完了は常に上/下に
  // 固定されるため、並べ替え対象は未着手グループのみに限定する
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [geoArrivalConflict, setGeoArrivalConflict] = useState<{ place: GeoPlace; runningTasks: DailyTask[] } | null>(null);
  const [masterEditMode] = useSetting("records.masterEditMode", "relink");
  const [afterHoursCutoff] = useSetting("report.afterHoursCutoff", "18:00");
  const [conditionEnabledStr] = useSetting("condition.enabled", "true");
  const conditionEnabled = conditionEnabledStr === "true";
  // 計測中のカードに時計を出すか。作業カードごとに読むと、カードの数だけDBの見張りができるのでここで読む
  const [showTaskClockStr] = useSetting("today.showTaskClock", "true");
  const showTaskClock = showTaskClockStr === "true";
  const [simpleButtonsStr] = useSetting("today.simpleButtons", "false");
  const simpleButtons = simpleButtonsStr === "true";
  // 下部タブバーに出す「今なにを計測しているか」。件数だけでは中身が分からないため、
  // 作業名と経過時間を帯で添える
  const runningStrip = useRunningTaskStrip(now);
  // 実行中/予定/完了でタブ分けして表示するモード。選んだタブは端末に保存し、次回も同じ表示にする
  const [taskViewTabRaw, setTaskViewTab] = useSetting("today.taskViewTab", "running");
  const taskViewTab: "running" | "pending" | "done" | "board" =
    taskViewTabRaw === "pending" || taskViewTabRaw === "done" || taskViewTabRaw === "board" ? taskViewTabRaw : "running";
  const [growthStageEnabledStr] = useSetting("today.growthStageEnabled", "true");
  const growthStageEnabled = growthStageEnabledStr === "true";
  const [shortcutsEnabledStr] = useSetting("today.shortcutsEnabled", "true");
  const shortcutsEnabled = shortcutsEnabledStr === "true";
  // 時間で自動に動く処理(時間割の終わり・休憩の強制停止・仮計測の開始・放置の打ち切り・予定の自動開始)が
  // 見る設定が、DBから読み終わったか。読み終わる前のuseSettingは既定値を返すので、作業一覧だけ先に
  // 届いた瞬間に「時間割で自動停止しない」「休憩の強制停止はまだ」「休憩帯なし」と誤って判断し、
  // 止めずに確認を出す・手で再開した作業をまた止める・休憩中に仮計測を始める、が起きていた。
  // 上の各useSettingより後に呼ぶ(同じ順に読み出すので、これが読み終わった時には上の値も届いている)
  const automationSettingsLoaded = useSettingsLoaded([
    "today.timeboxAutoStop",
    "today.provisionalBreakRanges",
    `today.breakStopHandled.${date}`,
    "today.provisionalEnabled",
    "today.untrackedThresholdMinutes",
    "today.provisionalIdleThresholdHours",
  ]);
  // 直近でマウス/キーボード操作があった時刻。放置検知で未計測を打ち切る起点に使う
  const lastActivityRef = useRef(Date.now());
  // 放置検知に引っかかった(しばらく操作がなかった)か。戻ってきた最初の周回で、戻った時刻を
  // 未計測の起点(resumeAnchorRef)にする。放置の間を未計測に数えると、12:00に打ち切った仮計測の後、
  // 16:00に戻った瞬間に「12:00からの仮計測(4時間)」がまたできていた
  const wasIdleRef = useRef(false);
  const resumeAnchorRef = useRef<number | null>(null);
  const idleFinishInFlightRef = useRef(false);
  const provisionalStartInFlightRef = useRef(false);
  // 複数のタブで開いている時、時刻で動く自動処理はロックを持てた1つのタブだけで動かす
  const automationLeader = useAutomationLock();
  // 本日まだ一度も作業を停止していない場合の未計測起点。ページを開いた/日付が変わった時刻を仮の起点とする
  const sessionAnchorRef = useRef(Date.now());
  useEffect(() => {
    sessionAnchorRef.current = Date.now();
  }, [date]);

  const tasks = useLiveQuery(
    () => db.dailyTasks.where("date").equals(date).sortBy("order"),
    [date]
  );
  // 🌟持ち越し: 昨日までに終わらなかった🌟付きの作業を、1日1回、今日の作業へ入れる(lib/carryOver.ts)
  useEffect(() => {
    let cancelled = false;
    void applyCarryOver(date).then((n) => {
      if (!cancelled && n > 0) showUndoToast(`🌟 持ち越しの作業を${n}件、今日に入れました`);
    });
    return () => {
      cancelled = true;
    };
  }, [date]);
  // 過去の日を見ている時のその日(null=今日)。覚えない(開けば今日)。
  // 見ている日が変わっても、自動の処理・開始・タイマーはすべて本当の今日(date・tasks)のまま動かす
  const [pastDate, setPastDate] = useState<string | null>(null);
  const viewDate = pastDate && pastDate < date ? pastDate : date;
  // 画面は裏でも置いたままなので、ほかのタブから戻った時は今日の表示に戻す(過去の日を見たまま残さない)
  useEffect(() => {
    if (!background) setPastDate(null);
  }, [background]);
  const isPastView = viewDate !== date;
  const pastTasks = useLiveQuery(
    async () => (isPastView ? await db.dailyTasks.where("date").equals(viewDate).sortBy("order") : []),
    [isPastView, viewDate]
  );
  const pastDoneTasks = useMemo(
    () =>
      (pastTasks ?? [])
        .filter((t) => t.status === "done" && !t.isProvisional)
        .sort((a, b) => (a.endedAt ?? a.startedAt ?? 0) - (b.endedAt ?? b.startedAt ?? 0) || a.order - b.order),
    [pastTasks]
  );
  /** その作業の日の作業一覧(今日なら今日、過去の日ならその日) */
  const tasksOfDay = (d: string): DailyTask[] => (d === date ? (tasks ?? []) : d === viewDate ? (pastTasks ?? []) : []);
  // 「分ける…」「まとめる…」の対象
  const [splittingTask, setSplittingTask] = useState<DailyTask | null>(null);
  const [mergingTask, setMergingTask] = useState<DailyTask | null>(null);
  // 作業の実測は同時に1つだけ。どの入口から始めても(仮計測・前日から計測中の作業も含め)、
  // 計測中が2つになったら後から始めた方だけを残す(lib/tasks.ts enforceSingleRunning)
  const allRunning = useLiveQuery(() => db.dailyTasks.where("status").equals("running").toArray(), []);
  useEffect(() => {
    if (!allRunning || allRunning.length < 2) return;
    enforceSingleRunning(todayStr()).catch((e) => console.error("計測中の作業の整理に失敗しました", e));
  }, [allRunning]);
  // 計測が新しく始まったら軽く振動させる(どの画面・どのモードから始めても同じ手応えにする)
  const runningIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!allRunning) return;
    const ids = new Set(allRunning.filter((t) => !t.isProvisional).map((t) => t.id));
    const prev = runningIdsRef.current;
    if (prev && [...ids].some((id) => !prev.has(id))) buzz(15);
    runningIdsRef.current = ids;
  }, [allRunning]);
  const favoritesRaw = useLiveQuery(
    () => db.masterTasks.filter((t) => t.isFavorite && !t.archived).toArray(),
    []
  );
  const favorites = useHomeFilteredMasterTasks(favoritesRaw);
  // お気に入りパネルの「完了した業務から再開」欄用: 本日中に同じ作業を何度も完了していても
  // 1つにまとめる(再開ボタンとして意味があるのは「その作業をもう一度始める」ことだけなので)
  const doneTodayUnique = useMemo(() => {
    const seen = new Set<string>();
    const result: DailyTask[] = [];
    for (const t of tasks ?? []) {
      if (t.status !== "done" || t.isProvisional) continue;
      const key = t.masterTaskId ?? `${t.category}::${t.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(t);
    }
    return result;
  }, [tasks]);
  const allMasterTasks = useLiveQuery(() => db.masterTasks.toArray(), []);
  const favoriteMasterIds = useMemo(
    () => new Set((allMasterTasks ?? []).filter((m) => m.isFavorite).map((m) => m.id)),
    [allMasterTasks]
  );
  const projects = useLiveQuery(() => db.projects.toArray(), []);
  const projectRecords = useLiveQuery(() => db.records.toArray(), []);
  const conditionLogs = useLiveQuery(
    () => db.conditionLogs.where("date").equals(date).sortBy("loggedAt"),
    [date]
  );
  // 案件・Todoから「本日の作業」に反映されたタスクは、元のTodoタスクを作業カード上に
  // 表示し、その場で完了チェック・編集(Todoタブへ遷移)ができるようにする
  const linkedTodoTasks = useLiveQuery(() => db.todoTasks.toArray(), []);

  const projectMap = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p])), [projects]);
  const projectTitleById = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.title])), [projects]);
  const todoTaskMap = useMemo(() => new Map((linkedTodoTasks ?? []).map((t) => [t.id, t])), [linkedTodoTasks]);
  // 案件の段階・ToDoのサブタスクから追加した作業は、通知などで「案件名 › 作業名」と出す(lib/workContext.ts)
  const workCtxSrc = useMemo(() => buildWorkContextSources(projects, linkedTodoTasks), [projects, linkedTodoTasks]);
  const workLabel = (t: { name: string; projectId?: string; todoTaskId?: string }) => workNameWithContext(t, workCtxSrc);
  // 案件ごとの累計作業時間（全期間の実績を合算）。案件から追加した作業のモチベーション表示に使う
  const projectTotalSeconds = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of projectRecords ?? []) {
      if (!r.projectId) continue;
      map.set(r.projectId, (map.get(r.projectId) ?? 0) + r.seconds);
    }
    return map;
  }, [projectRecords]);

  // 集計・ランキングで上位（累計時間トップ3）に入っている作業を、順位付きで把握しておく
  const topRankedKeys = useMemo(() => {
    if (!projectRecords || projectRecords.length === 0) return new Map<string, number>();
    const ranked = aggregateRecords(projectRecords, { type: "all" }, "total");
    // 作業の種類が少ないうちは「上位3位」に意味がない(使い始めて1件記録しただけで
    // 「集計ランキング1位」と出ていた)ので、4種類以上たまってから出す
    if (ranked.length < 4) return new Map<string, number>();
    return new Map(ranked.slice(0, 3).map((r, idx) => [r.key, idx]));
  }, [projectRecords]);

  // 同じ曜日・近い時間帯によく行っている作業を、過去の実績からワンタップ提案する
  const nowMinuteBucket = Math.floor(now / 60000);
  const suggestedTask = useMemo(() => {
    if (!projectRecords) return null;
    const nowDate = new Date(nowMinuteBucket * 60000);
    const suggestion = computeSuggestedTask(projectRecords, nowDate.getDay(), nowDate.getHours());
    if (!suggestion) return null;
    const alreadyToday = (tasks ?? []).some((t) => t.category === suggestion.category && t.name === suggestion.name);
    return alreadyToday ? null : suggestion;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectRecords, nowMinuteBucket, tasks]);

  // 「そろそろこの作業では?」は曜日・時間帯パターンだけを見るため、締切や残り時間までは
  // 考慮しない。その隙間を埋める「今この一手」: 期限が来ているToDoや、終業までの残り時間に
  // 収まらない普段の提案の代わりになる短時間の代替を、普段の提案で足りない時だけ出す
  const nextTaskPick = useMemo(() => {
    if (!projectRecords || !allMasterTasks || !linkedTodoTasks) return null;
    const nowDate = new Date(nowMinuteBucket * 60000);
    const pick = computeNextTaskPick({
      records: projectRecords,
      masterTasks: allMasterTasks,
      todoTasks: linkedTodoTasks,
      favoriteMasterIds,
      today: date,
      now: nowDate,
      afterHoursCutoff,
    });
    if (!pick) return null;
    const alreadyToday = (tasks ?? []).some((t) => t.category === pick.category && t.name === pick.name);
    return alreadyToday ? null : pick;
  }, [projectRecords, allMasterTasks, linkedTodoTasks, favoriteMasterIds, date, nowMinuteBucket, afterHoursCutoff, tasks]);

  async function startNextTaskPick() {
    if (!nextTaskPick) return;
    const masterId = nextTaskPick.masterTaskId ?? (await findOrCreateMasterTask(nextTaskPick.category, nextTaskPick.name, 0)).id;
    requestStartNew(nextTaskPick.category, nextTaskPick.name, nextTaskPick.estimatedSeconds, masterId);
  }

  useEffect(() => {
    setNotifPermission(getNotificationPermission());
  }, []);

  // 画面に出ている間は1秒ごと(経過時間の表示のため)。裏で動いている間は表示が要らないので、
  // 予定の時刻・時間割・休憩などの見張りに足りる5秒ごとにして、描き直しの負担(電池)を減らす
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), background ? 5000 : 1000);
    return () => clearInterval(id);
  }, [background]);

  // マウス/キーボード操作を監視し、放置検知（未計測の自動打ち切り）の起点として使う
  useEffect(() => {
    // 同じアプリを別の窓(PWAとブラウザなど)でも開いていると、触っていない方の窓が「放置」と判断して、
    // 使っている方の窓の仮計測を打ち切っていた。最後に触った時刻を窓どうしで共有する(書くのは15秒に1回)
    let lastShared = 0;
    function markActivity() {
      const t = Date.now();
      lastActivityRef.current = t;
      if (t - lastShared > 15_000) {
        lastShared = t;
        try {
          localStorage.setItem(ACTIVITY_KEY, String(t));
        } catch {
          // 共有できなくても、この窓の中の放置検知は働く
        }
      }
    }
    const events: (keyof WindowEventMap)[] = ["mousemove", "mousedown", "keydown", "touchstart", "wheel", "scroll"];
    events.forEach((ev) => window.addEventListener(ev, markActivity, { passive: true }));
    return () => events.forEach((ev) => window.removeEventListener(ev, markActivity));
  }, []);

  // タブがバックグラウンドから復帰した瞬間に、放置判定を取りこぼさないよう即座にチェックし直す
  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "visible") setNow(Date.now());
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  // キーボードショートカット: Space=計測中の作業を一時停止/一番上の一時停止中の作業を再開、
  // N=突発作業を追加、T=トラブル発生。入力欄にフォーカスしている時や修飾キー使用時は無効
  useEffect(() => {
    if (!shortcutsEnabled) return;
    function handleKeydown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // ほかのタブを見ている時・ボタンや選択欄にフォーカスがある時・ダイアログを開いている時は効かせない
      // (ボタンの上でSpaceを押すと計測が止まる、選択欄で「t」を打つとトラブル対応が始まる、が起きていた)
      if (background || tag === "BUTTON" || tag === "SELECT" || tag === "A" || document.querySelector(".modal-scrim")) return;

      if (e.code === "Space") {
        const running = (tasks ?? []).find((t) => t.status === "running" && !t.isProvisional);
        if (running) {
          e.preventDefault();
          pauseTask(running);
          return;
        }
        const paused = (tasks ?? []).find((t) => t.status === "paused");
        if (paused) {
          e.preventDefault();
          startTask(paused);
        }
        return;
      }
      if (e.key === "n" || e.key === "N") {
        setPastDate(null);
        setShowAddDialog(true);
      }
      if (e.key === "t" || e.key === "T") {
        startTrouble();
      }
    }
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [shortcutsEnabled, tasks, background]);

  // 「予測」（マスタの平均想定時間）。ガントチャートと同じ考え方で、同日中に同じ作業を
  // 複数回登録している場合は、既に今日積み上がった実績分を差し引いた残り予測にする。
  // 工程・改善の判断は実績ベースの予測を軸にする方針のため、個人が設定した「予定」の
  // 有無に関わらず、常にこちらを主役の目安として使う
  const predictedSecondsByTaskId = useMemo(() => {
    if (!tasks) return new Map<string, number>();
    return computePredictedSecondsByTaskId(tasks, allMasterTasks ?? [], now);
  }, [tasks, allMasterTasks, now]);

  // 演出テーマの警告表示(ティッカー・ビネット・走査線)用に、現在計測中かつ予測を
  // 超過している作業と、その中で最も危険度の高い階級をまとめておく
  const runningOverrunTasks = useMemo(() => {
    const overrunIds = new Set(computeRunningOverrunTaskIds(tasks ?? [], predictedSecondsByTaskId, now));
    return (tasks ?? []).filter((t) => overrunIds.has(t.id));
  }, [tasks, predictedSecondsByTaskId, now]);
  const worstRiskTier = useMemo(() => {
    if (!themedMode) return null;
    let worst: ReturnType<typeof getRiskTier> | null = null;
    for (const t of runningOverrunTasks) {
      const predSec = predictedSecondsByTaskId.get(t.id) ?? 0;
      if (predSec <= 0) continue;
      const ratio = segmentsAccumulatedMs(t, now) / 1000 / predSec;
      const tier = getRiskTier(ratio, themedMode);
      if (!worst || tier.level > worst.level) worst = tier;
    }
    return worst;
  }, [runningOverrunTasks, predictedSecondsByTaskId, now, themedMode]);

  // ライブモード時のみ、常に現在時刻を基準に自動配分を再計算する
  const liveAllocation = useMemo(() => {
    if (autoAllocateMode !== "live" || !tasks) return null;
    return computeAutoAllocation(tasks, predictedSecondsByTaskId, date, standardWorkEnd, now);
  }, [autoAllocateMode, tasks, predictedSecondsByTaskId, date, standardWorkEnd, now]);

  const effectiveAllocation =
    autoAllocateMode === "live" ? liveAllocation : autoAllocateMode === "manual" ? manualAllocation : null;

  function runManualAllocation() {
    if (!tasks) return;
    setManualAllocation(computeAutoAllocation(tasks, predictedSecondsByTaskId, date, standardWorkEnd, Date.now()));
    setManualAllocationAt(Date.now());
  }

  // 「まだこの作業中ですか?」で「続けている」を選んだ時刻(作業ID→時刻)。DBへの書き込みが
  // 作業一覧(useLiveQuery)に反映されるまでの一瞬に下のチェックが古い一覧で走ると、
  // 閉じたばかりの確認がまた開いてしまうため、反映を待たずに覚えておく
  const overrunDismissedAtRef = useRef(new Map<string, number>());
  const scheduleStartInFlightRef = useRef(false);

  // 予測超過チェック（通知 + 20分超過の画面確認）
  useEffect(() => {
    if (!tasks) return;
    for (const task of tasks) {
      const predicted = predictedSecondsByTaskId.get(task.id) ?? 0;
      if (task.status !== "running" || predicted <= 0) continue;
      const elapsedMs = segmentsAccumulatedMs(task, now);
      const predMs = predicted * 1000;
      if (elapsedMs > predMs && !task.notifiedOverrun) {
        notify("予測時間を超過しました", `${task.category} / ${workLabel(task)}`, `overrun-${task.id}`);
        db.dailyTasks.update(task.id, { notifiedOverrun: true });
      }
      const dismissedAt = Math.max(task.overrunPromptDismissedAt ?? 0, overrunDismissedAtRef.current.get(task.id) ?? 0);
      const sinceDismiss = dismissedAt ? now - dismissedAt : Infinity;
      const shown = task.overrunPromptShown || overrunDismissedAtRef.current.has(task.id);
      if (
        elapsedMs > predMs + OVERRUN_REPROMPT_MS &&
        (!shown || sinceDismiss > OVERRUN_REPROMPT_MS) &&
        !overrunTask &&
        // 灯りの書記では窓を出さず、止め忘れの下書き(灯りの下書き)で確かめる
        !akariLayout
      ) {
        setOverrunTask(task);
      }
    }
  }, [now, tasks, overrunTask, predictedSecondsByTaskId, akariLayout]);

  // タイムボックス(時間割)。枠の始まりは上の予定時刻の自動開始がそのまま受け持ち、
  // 枠の終わりで「時間です」と音・通知で知らせて、止めるか延ばすかを選ばせる
  // (設定で、確認せずにその場で止めることもできる)
  const timeboxes = useMemo(() => timeboxesOf(tasks ?? [], date), [tasks, date]);
  const [timeboxEndPrompt, setTimeboxEndPrompt] = useState<DailyTask | null>(null);
  useEffect(() => {
    if (!tasks || !automationSettingsLoaded || !automationLeader) return;
    const ended = findEndedTimeboxes(tasks, date, now);
    if (ended.length === 0) return;
    (async () => {
      // 「枠の終わりで止める」は、画面の値ではなくその時点のDBの値で判断する(読み込み前の既定値
      // "false"で判断して、止めるはずの作業に確認を出していたため)
      const autoStop = ((await db.settings.get("today.timeboxAutoStop"))?.value ?? "false") === "true";
      for (const task of ended) {
        // 「済み」の印はDBの最新の値を見て付ける(既に付いていれば、別の窓・直前の周回で知らせ済み)
        const claimed = await db.transaction("rw", db.dailyTasks, async () => {
          const cur = await db.dailyTasks.get(task.id);
          if (!cur || cur.timeboxEndHandled) return false;
          await db.dailyTasks.update(task.id, { timeboxEndHandled: true });
          return true;
        });
        if (!claimed) continue;
        playChime();
        notify("時間です", `「${workLabel(task)}」の枠が終わりました。途中でも止めて次へ`, `timebox-${task.id}`);
        if (autoStop) {
          await pauseTask(task);
          showUndoToast(`⏰ 時間です。「${workLabel(task)}」を止めました`);
        } else {
          setTimeboxEndPrompt(task);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, tasks, date, automationSettingsLoaded, automationLeader]);

  async function resolveTimeboxEnd(choice: "stop" | "extend" | "continue") {
    const target = timeboxEndPrompt;
    setTimeboxEndPrompt(null);
    if (!target) return;
    const latest = await db.dailyTasks.get(target.id);
    if (!latest) return;
    if (choice === "stop") {
      if (latest.status === "running") await pauseTask(latest);
    } else if (choice === "extend") {
      const updates = extendTimebox(await db.dailyTasks.where("date").equals(date).toArray(), latest.id, 5);
      await db.transaction("rw", db.dailyTasks, async () => {
        for (const u of updates) await db.dailyTasks.update(u.id, u.changes);
      });
    }
  }

  // 予定インポートで登録した作業(scheduledTime)が指定時刻になったら自動的に差し込み開始する
  useEffect(() => {
    // 予定の自動開始そのものは設定を見ないが、休憩の強制停止や仮計測と同じ周回で動くため、
    // それらの設定が読み終わってから始める(読み込み前に始めた計測を、直後に休憩の停止が止める等を避ける)
    if (!tasks || !automationSettingsLoaded || !automationLeader) return;
    // 同時に時刻が来た予定をまとめて始めると、どれも「何も計っていない」と見て一斉に計測中になる。
    // 1つずつ(前のが終わってから次の周回で)扱う
    const due = findDueScheduledTasks(tasks, date, now)[0];
    // 前の予定の「止めて始めますか」の確認が出ている間は、次の予定で上書きしない
    if (!due || scheduleStartInFlightRef.current || scheduleConflict) return;
    scheduleStartInFlightRef.current = true;
    autoStartScheduledTask(due).finally(() => {
      scheduleStartInFlightRef.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, tasks, date, automationSettingsLoaded, automationLeader]);

  const nextTaskId = useMemo(() => {
    if (!tasks) return null;
    const next = tasks.find(
      (t) => !t.isProvisional && (t.status === "pending" || t.status === "paused" || t.status === "running")
    );
    return next?.id ?? null;
  }, [tasks]);

  // 予測時間から、このまま順番どおり進めた場合の各作業の終了予定時刻を計算する
  // （個人が設定した「予定」があっても、終了見込みの計算自体は常に予測を基準にする）
  const projectedFinishByTaskId = useMemo(() => {
    const map = new Map<string, number>();
    if (!tasks) return map;
    let cursor = now;
    for (const task of tasks) {
      const predicted = predictedSecondsByTaskId.get(task.id) ?? 0;
      if (task.status === "done" || predicted <= 0) continue;
      if (task.status === "running") {
        const remainingMs = Math.max(0, predicted * 1000 - segmentsAccumulatedMs(task, now));
        const finish = now + remainingMs;
        map.set(task.id, finish);
        cursor = Math.max(cursor, finish);
      } else if (task.status === "paused") {
        const remainingMs = Math.max(0, predicted * 1000 - baseAccumulatedMs(task));
        const finish = now + remainingMs;
        map.set(task.id, finish);
        cursor = Math.max(cursor, finish);
      } else {
        cursor += predicted * 1000;
        map.set(task.id, cursor);
      }
    }
    return map;
  }, [tasks, now, predictedSecondsByTaskId]);

  // 一時停止・完了した時刻(実際にその操作をした瞬間)を返す。無ければ(古いデータ等)
  // 並び替えの基準にできないので、orderへのフォールバックが分かるようnullを返す
  function pauseOrFinishTime(t: DailyTask): number | null {
    if (t.stoppedAt !== undefined) return t.stoppedAt;
    if (t.status === "done") return t.endedAt ?? null;
    if (t.status === "paused") return t.segments[t.segments.length - 1]?.end ?? null;
    return null;
  }

  // 計測中の作業を一番上に、完了済みを一番下に沈める。未着手はもとの順番(order)のまま。
  // 一時停止中どうし・完了どうしは、追加した順(order)ではなく実際に一時停止/完了した順に
  // 並べる(一時停止/完了は、追加した順とは無関係にどれからでも操作されうるため、
  // orderのままだと「後から追加したのに先に一時停止した作業」が下に埋もれるなど
  // 直感に反する並びになっていた)
  const sortedTasks = useMemo(() => {
    if (!tasks) return [];
    const statusRank = (t: DailyTask) => (t.status === "running" ? 0 : t.status === "done" ? 2 : 1);
    return [...tasks].sort((a, b) => {
      const rankDiff = statusRank(a) - statusRank(b);
      if (rankDiff) return rankDiff;
      if (a.status === b.status && (a.status === "paused" || a.status === "done")) {
        const aTime = pauseOrFinishTime(a);
        const bTime = pauseOrFinishTime(b);
        if (aTime !== null && bTime !== null) return aTime - bTime;
      }
      return a.order - b.order;
    });
  }, [tasks]);

  // 実行中(running/paused)・予定(pending)・完了(done)のタブ分け表示用。件数はタブのバッジにも使う
  const nonProvisionalSortedTasks = useMemo(() => sortedTasks.filter((t) => !t.isProvisional), [sortedTasks]);
  const taskCountsByTab = useMemo(() => {
    let running = 0;
    let pending = 0;
    let done = 0;
    for (const t of nonProvisionalSortedTasks) {
      if (t.status === "running" || t.status === "paused") running++;
      else if (t.status === "pending") pending++;
      else if (t.status === "done") done++;
    }
    return { running, pending, done };
  }, [nonProvisionalSortedTasks]);
  // 下部タブバーの進捗ストリップ表示用(実行中/予定/完了の内訳比率の分母)
  const taskViewTotal = taskCountsByTab.running + taskCountsByTab.pending + taskCountsByTab.done;
  const visibleTasks = useMemo(
    () =>
      nonProvisionalSortedTasks.filter((t) => {
        if (taskViewTab === "running") return t.status === "running" || t.status === "paused";
        if (taskViewTab === "pending") return t.status === "pending";
        if (taskViewTab === "board") return false;
        return t.status === "done";
      }),
    [nonProvisionalSortedTasks, taskViewTab]
  );
  // 完了タブで一度に描く件数(新しい方から)
  const [doneShown, setDoneShown] = useState(30);
  const hiddenDoneCount = taskViewTab === "done" ? Math.max(0, visibleTasks.length - doneShown) : 0;

  // 予定タブ用: ToDo・案件の期限切れ/本日期限の件数サマリー。判定ロジックは
  // ToDoタブの「期限切れ」ビュー(TodoSection)・案件タブ(ProjectsSection)と揃える
  const pendingDueSummary = useMemo(() => {
    let todoOverdue = 0;
    let todoDueToday = 0;
    for (const t of linkedTodoTasks ?? []) {
      if (t.completed || !t.dueDate) continue;
      if (t.dueDate < date) todoOverdue++;
      else if (t.dueDate === date) todoDueToday++;
    }
    let projectOverdue = 0;
    let projectDueToday = 0;
    for (const p of projects ?? []) {
      if (p.completedAt) continue;
      if (p.dueDate < date) projectOverdue++;
      else if (p.dueDate === date) projectDueToday++;
    }
    return { todoOverdue, todoDueToday, projectOverdue, projectDueToday };
  }, [linkedTodoTasks, projects, date]);

  // 予定タブのバッジをタップした時の詳細表示用: 期限切れ・本日期限のToDo/案件そのものの一覧。
  // pendingDueSummaryと同じ条件で絞り込み、期日が早い(＝超過が大きい)ものから並べる
  const pendingDueTodoItems = useMemo(
    () =>
      (linkedTodoTasks ?? [])
        .filter((t) => !t.completed && t.dueDate && t.dueDate <= date)
        .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : 0)),
    [linkedTodoTasks, date]
  );
  const pendingDueProjectItems = useMemo(
    () =>
      (projects ?? [])
        .filter((p) => !p.completedAt && p.dueDate <= date)
        .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0)),
    [projects, date]
  );
  const [dueDetailKind, setDueDetailKind] = useState<"todo" | "project" | null>(null);

  // 予定タブの「期限切れのToDoを予定に入れる」: 期限切れのToDoをチェックで選び、まとめて今日の予定に入れる
  const [showOverdueTodoPicker, setShowOverdueTodoPicker] = useState(false);
  const overdueTodoItems = useMemo(() => pendingDueTodoItems.filter((t) => t.dueDate! < date), [pendingDueTodoItems, date]);
  const todoIdsInToday = useMemo(
    () => new Set((tasks ?? []).filter((t) => t.todoTaskId).map((t) => t.todoTaskId!)),
    [tasks]
  );
  function overdueTodoCategory(t: TodoTask): string {
    const parent = t.parentTaskId ? todoTaskMap.get(t.parentTaskId) : undefined;
    const projectId = t.projectId ?? parent?.projectId;
    return (projectId && projectMap.get(projectId)?.title) || t.category || parent?.category || "ToDo";
  }
  function overdueTodoSubtitle(t: TodoTask): string {
    const days = Math.round((new Date(`${date}T00:00:00`).getTime() - new Date(`${t.dueDate}T00:00:00`).getTime()) / 86400000);
    const parent = t.parentTaskId ? todoTaskMap.get(t.parentTaskId) : undefined;
    return `${days}日超過${parent ? `・「${parent.title}」のサブタスク` : ""}`;
  }
  async function addOverdueTodosToToday(items: BulkAddItem[]) {
    setShowOverdueTodoPicker(false);
    const { added, skipped } = await addTodosToToday(items, date);
    if (added.length === 0) {
      showUndoToast("選んだToDoは、どれも今日すでに予定に入っています");
      return;
    }
    const note = skipped > 0 ? `（すでに入っていた${skipped}件は除きました）` : "";
    showUndoToast(`${added.length}件を予定に入れました${note}`, async () => {
      const removed = await undoAddTodosToToday(added.map((t) => t.id));
      if (removed < added.length) showUndoToast(`もう始めていた${added.length - removed}件は予定に残しました`);
    });
  }

  // 声かけ・週の定時以降・1日の終わり・月初・朝の通知
  useTodayNotifications({
    date,
    now,
    records: projectRecords,
    conditionLogs,
    afterHoursCutoff,
    suggestedTask,
    dueDataReady: tasks !== undefined && linkedTodoTasks !== undefined && projects !== undefined,
    pendingCount: taskCountsByTab.pending,
    dueSummary: pendingDueSummary,
  });

  // 直近の「停止」時刻（完了した作業の終了時刻、または一時停止中の作業が
  // 一時停止した時刻のうち、リスト上で一番最後(orderが最大)の作業のもの）。
  // さかのぼって開始/再開する際の起点にする。本日まだ一度も停止していなければ、
  // ページを開いた時刻を仮の起点として扱う（そうしないと、初回の作業を始める前は
  // 未計測の自動開始が永遠に判定できないため）。
  // ※ 単純に全作業中で一番遅い時刻(endedAt/segmentsの終了時刻)を使うと、完了タブの
  // ガントチャート等で過去の作業の終了時刻を手動で伸ばした場合に、その作業が数値上
  // 一番大きくなってしまい、逆に本当に最後に一時停止/完了した作業がここに反映されない
  // という分かりづらい挙動になる。そのため「実際にその場で一時停止/完了の操作をした時刻」
  // (stoppedAt。手動編集では変わらない)を優先して使う。stoppedAtが無い(古いデータ)場合のみ、
  // 従来通り「一番最後にやった作業(orderが最大)」にフォールバックする
  const lastStopTime = useMemo(() => {
    if (!tasks) return null;
    const stopCandidates = tasks.filter(
      (t) =>
        (t.status === "done" && t.endedAt !== undefined) ||
        (t.status === "paused" && t.segments[t.segments.length - 1]?.end !== undefined)
    );
    if (stopCandidates.length === 0) return sessionAnchorRef.current;
    const withStoppedAt = stopCandidates.filter((t) => t.stoppedAt !== undefined);
    if (withStoppedAt.length > 0) {
      // 「最後に停止した作業」自体の特定にはstoppedAt(実際に操作した時刻。手動編集では
      // 変わらない)を使うが、返す時刻はその作業の実際の終了時刻(endedAt/区間の終了)にする。
      // stoppedAtをそのまま返すと、後から完了タブ等で終了時刻を編集していても反映されず、
      // 「前の作業が本当に何時に終わったか」ではなく「何時にボタンを押したか」になってしまうため
      const last = withStoppedAt.reduce((a, b) => (b.stoppedAt! > a.stoppedAt! ? b : a));
      return last.status === "done" ? last.endedAt! : last.segments[last.segments.length - 1].end!;
    }
    const last = stopCandidates.reduce((a, b) => (b.order > a.order ? b : a));
    return last.status === "done" ? last.endedAt! : last.segments[last.segments.length - 1].end!;
  }, [tasks]);

  // 未計測(仮計測)の起点。lastStopTimeは「最後に停止の操作をした作業」の実際の終了時刻なので、
  // 止め忘れた作業Aを12:00に「10:00に終了」で終えると10:00になる。ただ、複数の作業は同時に
  // 計測できるため、その間(例: 10:30〜11:30)に別の作業Bを計測していた場合、10:00から数えると
  // Bの1時間まで未計測として仮計測に含めてしまい、仮計測が異常に長くなっていた。
  // 未計測は「本日いずれかの作業で計測されていた最後の時刻」より後だけなので、それより前には戻さない
  const provisionalAnchorTime = useMemo(() => {
    if (lastStopTime === null || !tasks) return lastStopTime;
    let latestMeasuredEnd = lastStopTime;
    for (const t of tasks) {
      if (t.isProvisional) continue;
      for (const s of t.segments) {
        if (s.end !== undefined && s.end > latestMeasuredEnd) latestMeasuredEnd = s.end;
      }
    }
    return latestMeasuredEnd;
  }, [lastStopTime, tasks]);

  // 休憩などの除外時間帯を差し引いた「実質的な」直近停止時刻。未計測の自動開始や
  // 「さかのぼって開始/再開」で使う起点はこちらを使い、休憩時間を計測対象から除く
  const effectiveLastStopTime = useMemo(() => {
    if (lastStopTime === null) return null;
    return adjustStopTimeForBreaks(lastStopTime, now, date, breakRanges);
  }, [lastStopTime, now, date, breakRanges]);
  const effectiveProvisionalAnchorTime = useMemo(() => {
    if (provisionalAnchorTime === null) return null;
    return adjustStopTimeForBreaks(provisionalAnchorTime, now, date, breakRanges);
  }, [provisionalAnchorTime, now, date, breakRanges]);

  // 未割り当ての仮計測タスク（未計測時間が閾値を超えた際に自動生成される）
  const provisionalTask = useMemo(() => tasks?.find((t) => t.isProvisional) ?? null, [tasks]);
  // トラブル対応などで仮計測自体が一時停止中の場合は「計測中」ではないため、
  // 他の作業をブロックする対象からは除外する
  const provisionalActive = provisionalTask?.status === "running";

  // 仮計測タスクの割り当て先として選べる、本日の作業に登録済みの未着手/一時停止中タスク
  const candidateTasks = useMemo(
    () => (tasks ?? []).filter((t) => !t.isProvisional && (t.status === "pending" || t.status === "paused")),
    [tasks]
  );
  // 仮計測タスクの割り当て先として、完了済みの作業も「もう一度開始」する形で選べるようにする
  // (同じ作業を本日中に何度も完了していても、選択肢としては1つにまとめる)
  const completedTasksForProvisional = useMemo(() => {
    const seen = new Set<string>();
    const result: DailyTask[] = [];
    for (const t of tasks ?? []) {
      if (t.isProvisional || t.status !== "done") continue;
      const key = t.masterTaskId ?? `${t.category}::${t.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(t);
    }
    return result;
  }, [tasks]);

  // 同じ大項目・詳細作業名の組み合わせが同時に計測されないようにするため、
  // 現在計測中の（大項目, 作業名）の組み合わせを把握しておく
  const runningTaskKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const t of tasks ?? []) {
      if (t.status === "running" && !t.isProvisional) keys.add(`${t.category}::${t.name}`);
    }
    return keys;
  }, [tasks]);

  // 「計測中の作業を強調表示」設定用: 現在計測中（仮計測を除く）の作業ID一覧
  const runningTaskIds = useMemo(() => {
    const ids = new Set<string>();
    for (const t of tasks ?? []) {
      if (t.status === "running" && !t.isProvisional) ids.add(t.id);
    }
    return ids;
  }, [tasks]);

  // 放置の検知で仮計測を打ち切る(移動の停止は、動いた分をそのまま残すので従来どおり)。打ち切る時刻までの長さが1分に満たなければ、
  // 記録に残す意味がないので完了にせず消す(長さ0の「仮計測中」が完了に並ばないように)
  async function stopProvisionalAt(task: DailyTask, cutoff: number) {
    const measured = closedSegmentsMs(closeSegmentsAt(task.segments, cutoff).filter((s) => s.start < cutoff)) + (task.manualAdjustmentMs ?? 0);
    if (measured < 60_000) {
      await db.dailyTasks.delete(task.id);
      return;
    }
    await commitFinish(task, { endAtMs: cutoff });
  }

  // 上の不具合で残った、長さ0の「仮計測中」の完了と実績を片付ける(開いた時に1回)
  useEffect(() => {
    void cleanupZeroLengthProvisionals();
  }, []);

  // 誰も計測していない状態が閾値を超えたら、自動で仮計測タスクを立ち上げる（オフの場合は何もしない）。
  // 除外時間帯（休憩など）の最中は開始しない。しきい値の判定は休憩時間を差し引いた正味の経過時間で行うため、
  // 休憩をまたいでも休憩前に経過していた時間が無駄にならず、休憩が終わった時点で正しく超過を判定できる
  useEffect(() => {
    if (!automationSettingsLoaded) return;
    if (!provisionalEnabled) return;
    if (!tasks) return;
    // 放置(操作のない状態が放置検知の時間を超えている)の間は始めない。始めてもすぐ放置検知が
    // 「最後の操作時刻」で打ち切って長さ0の完了になり、それが繰り返されて完了が何百件もできていた
    // 計測中の作業がある間(長い会議を計っている等)は操作が無くても放置ではないので、印を付けない。
    // 付けると、後で「少し前に終わってた」で終わりを早めた時に、その間が未計測から抜け落ちていた
    const realRunning = (allRunning ?? []).some((t) => !t.isProvisional);
    if (realRunning) resumeAnchorRef.current = null;
    if (now - lastActivityAt(lastActivityRef.current) >= provisionalIdleMs) {
      if (!realRunning) wasIdleRef.current = true;
      return;
    }
    // 放置から戻った最初の周回: 戻った今を未計測の起点にする(放置の間は未計測に数えない)
    if (wasIdleRef.current) {
      wasIdleRef.current = false;
      resumeAnchorRef.current = now;
    }
    // 昨日から計り続けている作業がある間(日付をまたいだ直後)は始めない。今日の作業だけを見て
    // 「何も計っていない」と判断すると、その作業と仮計測が二重に進んでいた
    if ((allRunning ?? []).some((t) => !t.isProvisional)) return;
    const gapStart = findProvisionalStart({
      tasks,
      lastStopTime: provisionalAnchorTime,
      effectiveLastStopTime: effectiveProvisionalAnchorTime,
      now,
      date,
      breakRanges,
      thresholdMinutes,
      resumeAnchor: resumeAnchorRef.current,
    });
    if (gapStart === null) return;
    if (provisionalStartInFlightRef.current) return;
    provisionalStartInFlightRef.current = true;
    (async () => {
      // 止めてある仮計測(ほかの画面から作業を始めた時に止めたもの)があると、新しい仮計測を始められない
      // (1日に仮計測は1つ)。止めた時点までの分を「未分類」の記録として終えてから始める
      // (完了の一覧から作業名を直せる。長さ1分未満なら消す)
      const pausedProvisionals = (await db.dailyTasks.where("date").equals(date).toArray()).filter(
        (t) => t.isProvisional && t.status === "paused"
      );
      for (const t of pausedProvisionals) {
        const lastEnd = t.segments.reduce((m, sg) => Math.max(m, sg.end ?? sg.start), t.startedAt ?? 0);
        await stopProvisionalAt(t, lastEnd);
      }
      const added = await addProvisionalTaskIfIdle({
        id: uid(),
        date,
        category: "未分類",
        name: "仮計測中",
        estimatedSeconds: 0,
        status: "running",
        segments: [{ start: gapStart }],
        accumulatedMs: 0,
        startedAt: gapStart,
        isSpontaneous: true,
        isProvisional: true,
      });
      if (!added) return;
      setTaskViewTab("running");
    })()
      .catch((e) => console.error("仮計測の開始に失敗しました", e))
      .finally(() => {
        provisionalStartInFlightRef.current = false;
      });
  }, [automationSettingsLoaded, provisionalEnabled, tasks, now, provisionalAnchorTime, effectiveProvisionalAnchorTime, thresholdMinutes, date, breakRanges, provisionalIdleMs]);

  // 強制ストップ付きの休憩帯に入ったら、計測中の作業(仮計測含む)を一時停止し、
  // チェックリストを表示する。1つの休憩帯につき1回だけ行い(breakStopHandledで判定)、
  // その後は本人が休憩中に手動で計測を再開しても再度は割り込まない
  const breakStopInFlightRef = useRef<string | null>(null);
  useEffect(() => {
    if (!automationSettingsLoaded || !automationLeader) return;
    if (!activeForceStopRange || !tasks) return;
    const key = breakRangeKey(activeForceStopRange);
    if (breakStopHandled.has(key)) return;
    if (breakStopInFlightRef.current === key) return;
    breakStopInFlightRef.current = key;
    const range = activeForceStopRange;
    const runningTasks = tasks.filter((t) => t.status === "running");
    const handledKey = `today.breakStopHandled.${date}`;
    (async () => {
      // 「止めた」の記録は、画面の値ではなくその時点のDBの値に足し込む(lib/panelUsage.tsと同じ)。
      // 画面の値は読み込み前だと既定の"[]"なので、それを元に書くと記録が消え、手で再開した作業を
      // また止めていた。既に記録があれば(別の窓・直前の周回で止め済み)何もしない
      const alreadyHandled = await db.transaction("rw", db.settings, async () => {
        let list: unknown[] = [];
        try {
          const parsed = JSON.parse((await db.settings.get(handledKey))?.value ?? "[]");
          if (Array.isArray(parsed)) list = parsed;
        } catch {
          // 壊れた記録は空として扱う
        }
        if (list.includes(key)) return true;
        await db.settings.put({ key: handledKey, value: JSON.stringify([...list, key]) });
        return false;
      });
      if (alreadyHandled) return;
      for (const t of runningTasks) await pauseTask(t);
      setBreakChecklistRange(range);
    })()
      .catch((e) => console.error("休憩の強制停止に失敗しました", e))
      .finally(() => {
        breakStopInFlightRef.current = null;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [automationSettingsLoaded, automationLeader, activeForceStopRange, tasks, breakStopHandled, date]);

  // 放置検知: マウス/キーボード操作もタブの表示もない状態が一定時間続いたら、
  // 未計測の計測を「最後に操作していた時刻」で自動的に打ち切る。定時後・休日に
  // PCを開いたまま放置しても、際限なく計測され続けないようにするための保険
  useEffect(() => {
    // 放置検知の時間(provisionalIdleThresholdHours)が読み込み前の既定値(3時間)のままだと、
    // 短く設定している人の仮計測を打ち切れず、長く設定している人の仮計測を早く打ち切ってしまう
    if (!automationSettingsLoaded) return;
    // 0時を過ぎても前日の仮計測が計測中のまま残っていれば、それも同じように打ち切る
    // (今日の作業だけを見ていたため、夜に始まった仮計測が朝まで伸び続けていた)
    const target =
      provisionalTask?.status === "running"
        ? provisionalTask
        : (allRunning ?? []).find((t) => t.isProvisional && t.date < date);
    if (!target) return;
    const cutoff = inactivityCutoff(target, lastActivityAt(lastActivityRef.current), now, provisionalIdleMs);
    if (cutoff === null) return;
    if (idleFinishInFlightRef.current) return;
    idleFinishInFlightRef.current = true;
    // 放置で打ち切ったので、戻ってきた時は戻った時刻から未計測を数え直す(上の仮計測の自動開始)
    wasIdleRef.current = true;
    stopProvisionalAt(target, cutoff).then(() => {
      idleFinishInFlightRef.current = false;
      const hoursLabel = Math.round((provisionalIdleMs / 3600000) * 10) / 10;
      notify(
        "未計測を自動的に打ち切りました",
        `${hoursLabel}時間以上操作がなかったため、最後の操作時刻で計測を終了しました`,
        "provisional-idle-stop"
      );
    });
  }, [automationSettingsLoaded, now, provisionalTask, provisionalIdleMs, allRunning, date]);

  // 仮計測中は、開始時と一定間隔ごとに「何を計測中か・経過時間」を通知する
  // （オフの場合や、トラブル対応などで一時停止中の場合は何もしない）
  useEffect(() => {
    if (!provisionalNotifyEnabled || !provisionalTask || !provisionalActive) {
      provisionalNotifiedAtRef.current = null;
      return;
    }
    const last = provisionalNotifiedAtRef.current;
    if (last !== null && now - last < 5 * 60 * 1000) return;
    const elapsedMs = segmentsAccumulatedMs(provisionalTask, now);
    notify(
      "未計測時間を自動計測中",
      `${provisionalTask.category} / ${provisionalTask.name} ・経過 ${formatMsClock(elapsedMs)}`,
      "provisional-tracking"
    );
    provisionalNotifiedAtRef.current = now;
  }, [provisionalNotifyEnabled, provisionalTask, provisionalActive, now]);

  // 位置情報の監視(移動検知・登録地点への到着検知)。検知したことだけを受け取り、
  // 実際の作業の開始・打ち切りは下のeffectで最新のtasksを見て行う
  const geoMovement = useGeoMovementWatch(geoTrackingEnabled, geoDistanceThresholdMeters);
  const geoArrival = useGeoArrivalWatch(geoArrivalEnabled, geoPlaces);
  const arrivedPlaceEvent = geoArrival.arrivedEvent;

  // 到着イベント(arrivedPlaceEvent)を受けて、実際に作業を自動開始する。
  // ここは通常のレンダーサイクルで動くため、tasks等の最新stateを安全に参照できる
  useEffect(() => {
    if (!geoArrivalEnabled || !arrivedPlaceEvent || !geoPlaces) return;
    const place = geoPlaces.find((p) => p.id === arrivedPlaceEvent.placeId);
    if (!place) return;
    handleGeoArrival(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedPlaceEvent]);

  // 地点到着で自動開始がONの間、画面消灯で位置監視が止まらないようにする
  const wakeLock = useWakeLock(geoArrivalEnabled);
  // 登録地点の天気変化通知
  const weather = useWeatherWatch();

  // 移動を検知した(movementTickが進んだ)ら、他に計測中/仮計測中の作業がなければ
  // 「移動」の仮計測タスクを自動的に開始する。仕組みは未計測の自動計測と同じ仮計測枠を使う
  useEffect(() => {
    if (!geoTrackingEnabled) return;
    if (geoMovement.movementTick === 0) return;
    if (!tasks) return;
    if (tasks.some((t) => t.isProvisional)) return;
    if (tasks.some((t) => t.status === "running")) return;
    (async () => {
      const startAt = Date.now();
      const task = {
        id: uid(),
        date,
        category: geoCategorySetting || "移動",
        name: geoTaskNameSetting || "移動",
        estimatedSeconds: 0,
        status: "running" as const,
        segments: [{ start: startAt }],
        accumulatedMs: 0,
        startedAt: startAt,
        isSpontaneous: true,
        isProvisional: true,
      };
      if (!(await addProvisionalTaskIfIdle(task))) return;
      geoMovement.taskIdRef.current = task.id;
      setTaskViewTab("running");
      notify("移動を検知しました", `${task.category} / ${task.name} の自動計測を開始しました`, "geo-tracking-start");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geoMovement.movementTick]);

  // 移動検知で始めた仮計測は、一定時間位置情報の変化がなくなったら
  // (＝止まったら)最後に動いていた時刻で自動的に打ち切る
  useEffect(() => {
    if (!geoTrackingEnabled) return;
    if (!provisionalTask || provisionalTask.status !== "running") return;
    if (geoMovement.taskIdRef.current !== provisionalTask.id) return;
    const cutoff = inactivityCutoff(provisionalTask, geoMovement.lastMovedAtRef.current, now, geoStillMs);
    if (cutoff === null) return;
    if (geoFinishInFlightRef.current) return;
    geoFinishInFlightRef.current = true;
    commitFinish(provisionalTask, { endAtMs: cutoff }).then(() => {
      geoFinishInFlightRef.current = false;
      geoMovement.taskIdRef.current = null;
      const minutesLabel = Math.round((geoStillMs / 60000) * 10) / 10;
      notify(
        "移動の自動計測を終了しました",
        `${minutesLabel}分以上、位置情報の変化がなかったため終了しました`,
        "geo-tracking-stop"
      );
    });
  }, [now, provisionalTask, geoTrackingEnabled, geoStillMs]);

  // ホーム画面ショートカット(manifestのshortcuts、/?quickstart=1〜4)からの起動を検知する。
  // URLのクエリはその場で消し、実際の処理はtasks/allMasterTasksの読み込みを待ってから行う
  // ホーム画面ショートカット(/?stamp=1)からの打刻。裏で動いている時は、表に出ている打刻ボタンが受け取る
  useEffect(() => {
    if (background) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("stamp") !== "1") return;
    window.history.replaceState({}, "", window.location.pathname);
    addQuickStamp().then(setJustStamped);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const slotStr = params.get("quickstart");
    if (!slotStr) return;
    window.history.replaceState({}, "", window.location.pathname);
    const slot = Number(slotStr);
    if (Number.isFinite(slot)) setPendingQuickSlot(slot);
  }, []);

  useEffect(() => {
    if (pendingQuickSlot === null) return;
    if (!tasks || !allMasterTasks) return;
    const slot = pendingQuickSlot;
    setPendingQuickSlot(null);
    handleQuickStart(slot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingQuickSlot, tasks, allMasterTasks]);

  // 裏で動いている時は画面の中の知らせが見えないので、同じ文をトーストでも出す
  useEffect(() => {
    if (quickActionMessage && background) showUndoToast(quickActionMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickActionMessage]);

  // 本日の作業を独自の画面に差し替えるモードの「道具袋」(components/TodayToolsDock.tsx)から、
  // この画面の操作(トラブル・突発作業・段取り・時間割・明日の下書き・振り返り)を呼び出す
  useEffect(() => {
    function onAction(e: Event) {
      const kind = (e as CustomEvent<string>).detail;
      // 道具袋からの操作は今日の作業に対するものなので、今日の表示に戻す
      setPastDate(null);
      if (kind === "trouble") startTrouble();
      else if (kind === "add") setShowAddDialog(true);
      else if (kind === "dayPlan") setShowDayPlan(true);
      else if (kind === "timebox") setShowTimebox(true);
      else if (kind === "tomorrow") setShowTomorrowDraft(true);
      else if (kind === "reflection") setShowReflection(true);
      else if (kind === "capture") openQuickCapture();
      else if (kind === "search") openSearch();
      else if (kind === "history") openHistory();
    }
    window.addEventListener(TODAY_ACTION_EVENT, onAction);
    return () => window.removeEventListener(TODAY_ACTION_EVENT, onAction);
  });

  useEffect(() => {
    if (!quickActionMessage) return;
    const id = setTimeout(() => setQuickActionMessage(null), 6000);
    return () => clearTimeout(id);
  }, [quickActionMessage]);

  // クイック起動枠(1〜4)に割り当てられた作業を、状況に応じて開始/再開/終了する
  // (計測中なら終了、一時停止中なら再開、それ以外なら新しく開始)ワンタップ用のトグル処理
  async function handleQuickStart(slot: number) {
    setPastDate(null);
    if (!quickStartEnabled) {
      setQuickActionMessage("ホーム画面ショートカットからのクイック起動は設定でOFFになっています。");
      return;
    }
    const master = (allMasterTasks ?? []).find((m) => m.quickSlot === slot);
    if (!master) {
      setQuickActionMessage(
        `クイック起動${slot}にはまだ作業が割り当てられていません。「お気に入り」欄の番号ボタンから割り当てできます。`
      );
      return;
    }
    const activeToday = (tasks ?? []).filter((t) => t.masterTaskId === master.id && !t.isProvisional);
    const running = activeToday.find((t) => t.status === "running");
    if (running) {
      await finishTask(running);
      setQuickActionMessage(`🛑「${master.category} / ${master.name}」を終了しました`);
      return;
    }
    const paused = activeToday.find((t) => t.status === "paused");
    if (paused) {
      await startTask(paused);
      setQuickActionMessage(`▶「${master.category} / ${master.name}」を再開しました`);
      return;
    }
    const estimatedSeconds = await computeRemainingEstimatedSeconds(date, master.category, master.name, master.estimatedSeconds);
    requestStartNew(master.category, master.name, estimatedSeconds, master.id);
    setQuickActionMessage(`▶「${master.category} / ${master.name}」を開始しました`);
  }

  // お気に入り作業をクイック起動枠(1〜4)に割り当て/解除する。既に他の作業が
  // その枠を使っていた場合は先にその割り当てを外す(枠は常に最大1件のみ)
  async function toggleQuickSlot(masterId: string, slot: number) {
    const current = (allMasterTasks ?? []).find((m) => m.id === masterId);
    if (!current) return;
    if (current.quickSlot === slot) {
      await db.masterTasks.update(masterId, { quickSlot: undefined });
      return;
    }
    const holder = (allMasterTasks ?? []).find((m) => m.quickSlot === slot && m.id !== masterId);
    if (holder) await db.masterTasks.update(holder.id, { quickSlot: undefined });
    await db.masterTasks.update(masterId, { quickSlot: slot });
  }

  // 音声コマンドの発話結果を解釈して実行する。「○○を開始」で、その名前に近い
  // お気に入り/マスタの作業があれば開始し、無ければその場で新規の突発作業として開始する。
  // 「終了」「一時停止」は対象名が無ければ今計測中の作業を対象にする
  async function handleVoiceResult(transcript: string) {
    const command = parseVoiceCommand(transcript);
    if (!command) return;

    if (command.action === "finish") {
      const target = command.target
        ? (tasks ?? []).find(
            (t) => (t.status === "running" || t.status === "paused") && !t.isProvisional && (t.name.includes(command.target!) || command.target!.includes(t.name))
          )
        : undefined;
      const running = target ?? (tasks ?? []).find((t) => t.status === "running" && !t.isProvisional);
      if (!running) {
        const message = "対象の計測中の作業が見つかりませんでした";
        setQuickActionMessage(`🎤「${transcript}」→ ${message}`);
        if (handsFreeMode) speak(message);
        return;
      }
      await finishTask(running);
      const message = `「${running.category} / ${workLabel(running)}」を終了しました`;
      setQuickActionMessage(`🎤「${transcript}」→ 🛑${message}`);
      if (handsFreeMode) speak(message);
      return;
    }

    if (command.action === "pause") {
      const running = (tasks ?? []).find((t) => t.status === "running" && !t.isProvisional);
      if (!running) {
        const message = "計測中の作業が見つかりませんでした";
        setQuickActionMessage(`🎤「${transcript}」→ ${message}`);
        if (handsFreeMode) speak(message);
        return;
      }
      await pauseTask(running);
      const message = `「${running.category} / ${workLabel(running)}」を一時停止しました`;
      setQuickActionMessage(`🎤「${transcript}」→ ‖${message}`);
      if (handsFreeMode) speak(message);
      return;
    }

    if (command.action === "status") {
      const running = (tasks ?? []).find((t) => t.status === "running" && !t.isProvisional);
      const pendingCount = (tasks ?? []).filter((t) => t.status === "pending").length;
      let message: string;
      if (running) {
        const elapsedMs = segmentsAccumulatedMs(running, now);
        message = `現在「${running.category} ${workLabel(running)}」を計測中です。経過時間は${formatMsClock(elapsedMs)}です。`;
      } else {
        message = "現在計測中の作業はありません。";
      }
      if (pendingCount > 0) message += `予定が${pendingCount}件残っています。`;
      setQuickActionMessage(`🎤「${transcript}」→ ${message}`);
      if (handsFreeMode) speak(message);
      return;
    }

    const target = command.target?.trim();
    if (!target) return;
    const master = (allMasterTasks ?? []).find((m) => m.name.includes(target) || target.includes(m.name));
    if (master) {
      const estimatedSeconds = await computeRemainingEstimatedSeconds(date, master.category, master.name, master.estimatedSeconds);
      requestStartNew(master.category, master.name, estimatedSeconds, master.id);
      const message = `「${master.category} / ${master.name}」を開始しました`;
      setQuickActionMessage(`🎤「${transcript}」→ ▶${message}`);
      if (handsFreeMode) speak(message);
      return;
    }
    requestStartNew("音声", target, 0, undefined);
    const message = `「音声 / ${target}」を新規作業として開始しました`;
    setQuickActionMessage(`🎤「${transcript}」→ ▶${message}`);
    if (handsFreeMode) speak(message);
  }

  // 1回分の音声認識セッションを開始する。ハンズフリーモードでは認識が終わる(onend)たびに
  // 呼び直して連続的な聞き取りを実現する
  function beginListeningSession(): boolean {
    const recognition = createSpeechRecognition();
    if (!recognition) {
      setVoiceUnsupported(true);
      setQuickActionMessage("この端末・ブラウザは音声入力に対応していません");
      return false;
    }
    voiceRecognitionRef.current = recognition;
    recognition.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript ?? "";
      if (transcript) handleVoiceResult(transcript);
    };
    recognition.onerror = () => {
      if (!handsFreeActiveRef.current) {
        setQuickActionMessage("音声を認識できませんでした。もう一度お試しください");
      }
    };
    recognition.onend = () => {
      if (handsFreeActiveRef.current) {
        restartListeningIfHandsFree();
      } else {
        setVoiceListening(false);
      }
    };
    recognition.start();
    return true;
  }

  // 読み上げ(speak)中はマイクが自分の声を拾ってしまうため、speechSynthesisが
  // 話し終わるのを待ってから聞き取りを再開する
  function restartListeningIfHandsFree(attempt = 0) {
    if (!handsFreeActiveRef.current) return;
    if (typeof window !== "undefined" && window.speechSynthesis?.speaking && attempt < 30) {
      setTimeout(() => restartListeningIfHandsFree(attempt + 1), 300);
      return;
    }
    setTimeout(() => {
      if (handsFreeActiveRef.current) beginListeningSession();
    }, 400);
  }

  function startVoiceListening() {
    if (voiceListening) return;
    handsFreeActiveRef.current = handsFreeMode;
    const ok = beginListeningSession();
    if (ok) setVoiceListening(true);
  }

  function stopVoiceListening() {
    handsFreeActiveRef.current = false;
    voiceRecognitionRef.current?.stop();
    setVoiceListening(false);
  }

  // ボタンを押した時点では中身を確認するだけで、実際の生成(既存の削除・追加)は
  // 確認モーダルで「生成する」を押すまで行わない。ネイティブのconfirm/alertは
  // テーマの見た目に合わず浮いてしまうため、他の確認と同じ自前のModalに揃えた
  const [templateConfirm, setTemplateConfirm] = useState<{ items: TemplateItem[]; replaceCount: number } | null>(
    null
  );

  // テンプレートで置き換えるのは、未着手・一時停止中の作業だけ。完了した作業は時間が既に実績に入っており、
  // 消すと後から編集・取り消しができなくなる。計測中の作業と仮計測(未計測の時間)も、消すと計った時間が
  // 失われるので残す
  // 置き換えるのは手を付けていない作業だけ。一時停止中でも計った時間がある作業は、消すとその時間が
  // 失われるので残す(完了・計測中・仮計測と同じ扱い)
  // 置き換える作業の判定と、既にある作業を作らない判定は lib/automation.ts(isReplacedByTemplate・templateItemsToCreate)

  async function requestGenerateFromTemplate() {
    // テンプレートは月〜金だけ。土日は月曜のものを黙って使わず、曜日を選んでもらう
    if (weekday === null) {
      showUndoToast("土日のテンプレートがありません。使う曜日を選んでから作ってください。");
      return;
    }
    const items = await db.templateItems.where("weekday").equals(weekday).sortBy("order");
    if (items.length === 0) {
      showUndoToast(`${WEEKDAY_LABELS[weekday]}曜日のテンプレートが空です。先に「曜日別テンプレート」で登録してください。`);
      return;
    }
    const existing = (await db.dailyTasks.where("date").equals(date).toArray()).filter((t) => !t.isProvisional);
    // 仮計測のほかに作業が無ければ、消えるものが無いので確認せずにそのまま作る(後から「元に戻す」もできる)
    if (existing.length === 0) {
      await generateFromTemplate(items);
      return;
    }
    setTemplateConfirm({ items, replaceCount: existing.filter(isReplacedByTemplate).length });
  }

  async function confirmGenerateFromTemplate() {
    if (!templateConfirm) return;
    const { items } = templateConfirm;
    setTemplateConfirm(null);
    await generateFromTemplate(items);
  }

  async function generateFromTemplate(items: TemplateItem[]) {
    // 確認を出した後に状態が変わっていることがあるので、消す対象はこの時点のDBから選び直す
    const { removed, created, skipped } = await db.transaction("rw", db.dailyTasks, db.masterTasks, async () => {
      const existing = await db.dailyTasks.where("date").equals(date).toArray();
      const removed = existing.filter(isReplacedByTemplate);
      const kept = existing.filter((t) => !isReplacedByTemplate(t));
      if (removed.length > 0) await db.dailyTasks.bulkDelete(removed.map((t) => t.id));
      // 残した作業(計測中・完了)と並び順が重ならないよう、その後ろに並べる
      const baseOrder = kept.reduce((m, t) => Math.max(m, t.order + 1), 0);
      const toCreate = templateItemsToCreate(items, kept);
      const masters = await db.masterTasks.bulkGet(toCreate.map((i) => i.masterTaskId ?? ""));
      const created: DailyTask[] = toCreate.map((item, idx) => ({
        ...(masters[idx]?.carryOver ? { carryOver: true } : {}),
        id: uid(),
        date,
        order: baseOrder + idx,
        masterTaskId: item.masterTaskId,
        category: item.category,
        name: item.name,
        estimatedSeconds: item.estimatedSeconds,
        status: "pending",
        segments: [],
        accumulatedMs: 0,
        isSpontaneous: false,
      }));
      await db.dailyTasks.bulkAdd(created);
      return { removed, created, skipped: items.length - toCreate.length };
    });
    const skippedNote = skipped > 0 ? `（今日すでにある${skipped}件は作りませんでした）` : "";
    showUndoToast(`テンプレートから${created.length}件作りました${skippedNote}`, async () => {
      await db.transaction("rw", db.dailyTasks, async () => {
        // 作った作業のうち、その後に始めた・直したものは残す(作ったときのままのものだけ消す)
        for (const t of created) {
          const current = await db.dailyTasks.get(t.id);
          if (current && current.status === "pending" && JSON.stringify(current) === JSON.stringify(t)) {
            await db.dailyTasks.delete(t.id);
          }
        }
        // 置き換えで消した作業を、消す前の姿に戻す(同じIDが既にあれば、そちらを優先して触らない)
        for (const t of removed) {
          if (!(await db.dailyTasks.get(t.id))) await db.dailyTasks.put(t);
        }
      });
    });
  }

  // 当日まだ何も開始しておらず、体調記録も未設定の状態で最初の作業を開始しようとした場合、
  // 体調を選んでから開始できるよう一旦保留する。体調記録がOFF・すでに何か開始済み・
  // すでに体調を記録済みのいずれかならそのまま実行する。呼び出し元がawaitできるよう、
  // 保留された場合はモーダルでの選択/スキップが終わるまで解決しないPromiseを返す
  function gateFirstStart(action: () => void | Promise<void>): Promise<void> {
    const alreadyStartedSomething = (tasks ?? []).some((t) => t.status !== "pending");
    const alreadyLoggedCondition = (conditionLogs ?? []).length > 0;
    if (conditionEnabled && !alreadyStartedSomething && !alreadyLoggedCondition) {
      return new Promise<void>((resolve) => {
        setPendingConditionStart(() => async () => {
          await action();
          resolve();
        });
      });
    }
    return Promise.resolve(action());
  }

  // takeOver: 作業カードの「開始/再開」「HH:MMから開始/再開」から、利用者が自分で始めた時に指定する。
  // ほかに計測中の作業(仮計測を除く)があれば、先にそれを一時停止してからこの作業を計測中にする。
  // 計測中が2つになった時の整理(lib/tasks.ts enforceSingleRunning)は「いちばん後から計測を始めた
  // もの」を残すため、「10:00から開始」のようにさかのぼって始めると、10:30から計測中だった別の作業の
  // 方が後になり、今始めた作業の方が止められていた。止める時刻は今(さかのぼった開始時刻で止めると、
  // 止められる側のそれまで計った時間が黙って消えてしまうため。重なった分は時刻の編集で直せる)。
  // 仮計測の割り当てなど、内部から呼ぶ開始では指定しない(それぞれの流れが仮計測を片付ける)
  async function startTask(task: DailyTask, startAt: number = Date.now(), takeOver = false) {
    const doStart = async () => {
      if (takeOver) {
        const others = await db.dailyTasks
          .where("date")
          .equals(task.date)
          .filter((t) => t.status === "running" && !t.isProvisional && t.id !== task.id)
          .toArray();
        for (const other of others) await pauseDailyTask(other, Date.now());
      }
      const segments = [...task.segments, { start: startAt }];
      // さかのぼって開始/再開した場合、その時点で既に「予定超過+20分」を
      // 超えていることがあり得るが、開始直後に超過確認ダイアログが出るのは
      // 紛らわしいため、この時点では抑制しておく（超過が続けば通常どおり後で再表示される）
      const isRetroactive = startAt < Date.now() - 5000;
      await db.dailyTasks.update(task.id, {
        segments,
        status: "running",
        startedAt: task.startedAt ?? startAt,
        ...(isRetroactive ? { overrunPromptShown: true, overrunPromptDismissedAt: Date.now() } : {}),
      });
      // 予定・一時停止中からの開始/再開も、insertRunningTaskと同様に実行中タブへ切り替える
      setTaskViewTab("running");
    };
    await gateFirstStart(doStart);
  }

  async function insertRunningTask(
    category: string,
    name: string,
    estimatedSeconds: number,
    masterTaskId: string | undefined,
    startAt: number,
    links?: DailyTaskLinks & Pick<DailyTask, "hasPlan">,
    /** 仮計測から引き継ぐ、startAtより前の閉じた区間 */
    carried: TimeSegment[] = []
  ) {
    const doInsert = async () => {
      const count = (await db.dailyTasks.where("date").equals(date).toArray()).length;
      // 未計測(仮計測)分をさかのぼって合算した場合など、startAtが過去の時刻だと
      // 作成直後から既に「予測時間を大幅に超過」扱いになり得る。startTaskの
      // さかのぼって開始/再開と同様、この場合は超過確認ダイアログを抑制しておく
      // (超過が続けば通常どおり後で再表示される)
      const isRetroactive = startAt < Date.now() - 5000;
      const task: DailyTask = {
        id: uid(),
        date,
        order: count,
        masterTaskId,
        category,
        name,
        estimatedSeconds,
        status: "running",
        segments: [...carried, { start: startAt }],
        accumulatedMs: closedSegmentsMs(carried),
        startedAt: carried[0]?.start ?? startAt,
        isSpontaneous: true,
        ...(links ?? {}),
        ...(isRetroactive ? { overrunPromptShown: true, overrunPromptDismissedAt: Date.now() } : {}),
      };
      await db.dailyTasks.add(task);
      // お気に入り・クイック起動・音声操作・提案作業など、この関数を通る「すぐ開始」系の
      // 起動は全て、開始した作業がひと目で見えるよう実行中タブに切り替える
      setTaskViewTab("running");
    };
    await gateFirstStart(doInsert);
  }

  // 登録地点に対応する作業を、実際に開始する。マスタが無ければ作成し、同日中の
  // 繰り越し分を差し引いた残り予測時間を初期の想定時間として使う（お気に入り起動と同じ考え方）
  async function startGeoArrivalTask(place: GeoPlace) {
    const master = await findOrCreateMasterTask(place.category, place.name, 0);
    const estimatedSeconds = await computeRemainingEstimatedSeconds(date, place.category, place.name, master.estimatedSeconds);
    await insertRunningTask(place.category, place.name, estimatedSeconds, master.id, Date.now());
  }

  // 登録地点への到着を検知した際の入口。予定インポートの自動開始と同様、既に計測中の
  // 作業があれば自動で割り込まず、停止して開始するか確認する
  async function handleGeoArrival(place: GeoPlace) {
    const runningTasks = (tasks ?? []).filter((t) => t.status === "running");
    notify("到着を検知しました", `${place.label}: ${place.category} / ${place.name}`, `geo-arrival-${place.id}-${Date.now()}`);
    if (runningTasks.length > 0) {
      setGeoArrivalConflict({ place, runningTasks });
      return;
    }
    await startGeoArrivalTask(place);
  }

  // 地点到着の自動開始と、計測中の作業がバッティングした際の確認モーダルへの回答を反映する
  async function resolveGeoArrivalConflict(startHere: boolean) {
    if (!geoArrivalConflict) return;
    const { place, runningTasks } = geoArrivalConflict;
    setGeoArrivalConflict(null);
    if (!startHere) return;
    for (const r of runningTasks) await pauseTask(r);
    await startGeoArrivalTask(place);
  }

  // 新規作業（突発作業の追加・お気に入り）をすぐ開始しようとした際、未計測(仮計測)が
  // 計測中なら二重に計測が進行してしまうため、先に判断を仰ぐ
  function requestStartNew(
    category: string,
    name: string,
    estimatedSeconds: number,
    masterTaskId: string | undefined,
    links?: DailyTaskLinks & Pick<DailyTask, "hasPlan">
  ) {
    // 始めた作業が見えるよう、過去の日を見ていたら今日へ戻す
    setPastDate(null);
    if (provisionalActive) {
      setPendingStart({ category, name, estimatedSeconds, masterTaskId, links });
      return;
    }
    insertRunningTask(category, name, estimatedSeconds, masterTaskId, Date.now(), links);
  }

  // 未計測(仮計測)分を、これから開始する作業に合算する（未計測の開始時刻からそのまま続けて計測）
  async function resolvePendingStartMerge() {
    if (!pendingStart || !provisionalTask) return;
    const provisionalId = provisionalTask.id;
    // 仮計測の区間をそのまま引き継ぐ(開始時刻から1区間にすると、仮計測が止まっていた間の
    // ほかの作業の時間と重なっていた)
    const { closed, openStart } = provisionalCarry(provisionalTask.segments);
    await db.transaction("rw", db.dailyTasks, async () => {
      await insertRunningTask(pendingStart.category, pendingStart.name, pendingStart.estimatedSeconds, pendingStart.masterTaskId, openStart ?? Date.now(), pendingStart.links, closed);
      await db.dailyTasks.delete(provisionalId);
    });
    setPendingStart(null);
  }

  // 未計測(仮計測)分は記録せずに打ち切り、これから開始する作業は今の時刻から新たに計測する
  async function resolvePendingStartDiscard() {
    if (!pendingStart || !provisionalTask) return;
    const provisionalId = provisionalTask.id;
    await db.transaction("rw", db.dailyTasks, async () => {
      await insertRunningTask(pendingStart.category, pendingStart.name, pendingStart.estimatedSeconds, pendingStart.masterTaskId, Date.now(), pendingStart.links);
      await db.dailyTasks.delete(provisionalId);
    });
    setPendingStart(null);
  }

  // この作業の開始より前に終わった完了作業のうち、いちばん遅い終了時刻を返す。
  // 完了作業の時刻編集ダイアログで「前の作業の終了時刻を開始時刻に使う」ための参照値
  // (並び順で選ぶと、後から足した作業や並べ替えた作業で、時刻の上で前でない作業を選んでいた)
  function findPreviousTaskEndedAt(task: DailyTask): number | null {
    const start = taskStartEdge(task);
    let best: number | null = null;
    for (const t of tasksOfDay(task.date)) {
      if (t.id === task.id || t.isProvisional || t.status !== "done") continue;
      const end = taskEndEdge(t);
      if (end === undefined || (start !== undefined && end > start)) continue;
      if (best === null || end > best) best = end;
    }
    return best;
  }

  // 完了した作業の作業マスタのID。以前は、作業マスタを持たずに完了した作業(トラブル対応・完了前に
  // 名前を変えた作業・仮計測のまま完了した作業)にはマスタが書き戻されず、実績だけにマスタが付いていた。
  // その頃のデータでも実績を探せるよう、区分・作業名からマスタを探す(無ければ作らない)
  async function masterIdOfDoneTask(task: DailyTask): Promise<string | undefined> {
    if (task.masterTaskId) return task.masterTaskId;
    const cat = task.category.trim();
    const nm = task.name.trim();
    const master =
      (await db.masterTasks.filter((m) => m.category === cat && m.name === nm).first()) ??
      (await db.masterTasks
        .filter((m) => normalizeMasterKey(m.category) === normalizeMasterKey(cat) && normalizeMasterKey(m.name) === normalizeMasterKey(nm))
        .first());
    return master?.id;
  }

  // 作業内容の編集を保存する。完了済み(done)の場合は、既に作成済みの実績(WorkRecord)にも反映する。
  // 同じ区分/作業名の実績は日付ごとに1件へ合算されているため、実績時間の変更は差分(delta)を
  // その実績にそのまま加減することで、他の作業から合算された分にも影響を与えず正しく反映できる。
  // 区分/作業名の変更は設定(records.masterEditMode)に従い、マスタ自体をリネームするか、
  // 別マスタ(既存 or 新規)に実績ごと繋ぎ変える。開始/終了時刻が指定された場合は、最初/最後の
  // セグメントの端をその時刻に合わせて伸縮させ、実績時間(accumulatedMs)はセグメント合計から
  // 再計算する（開始・終了・実績時間は常に連動する）
  async function applyTaskEdit(
    task: DailyTask,
    category: string,
    name: string,
    actualSeconds?: number,
    note?: string,
    method?: string,
    startedAtOverride?: number,
    endedAtOverride?: number
  ): Promise<TaskEditResult> {
    const renamed = category !== task.category || name !== task.name;

    if (task.status === "running" || task.status === "paused") {
      // 計測中/一時停止中の作業は、まだ終了していないため開始時刻だけをさかのぼって
      // 修正できるようにする(最初の区間のstartを動かすだけで、計測中の区間の経過分は
      // segmentsAccumulatedMsが都度計算するため、accumulatedMsは確定済みの区間のみで
      // 再計算すればよい)
      let segments = task.segments;
      if (startedAtOverride !== undefined && segments.length > 0) {
        // 一時停止を挟んだ後ろの区間へ開始を動かした時は、それより前の区間を落とす(lib/segmentEdit.ts)
        const retimed = retimeSegments(segments, startedAtOverride);
        if (!retimed) {
          // 以前はここでalertを出していたが、編集画面は既に閉じていて、ほかの変更(名前・メモなど)も
          // 消えていた。保存できなかった理由を返し、編集画面を開いたままその場に出す
          return { ok: false, message: "開始時刻を保存できません。今の計測の始まりより前の時刻にしてください" };
        }
        segments = retimed;
      }
      const segmentsChanged = segments !== task.segments;
      const taskUpdates: Partial<DailyTask> = {
        category,
        name,
        note,
        method,
        ...(renamed ? { masterTaskId: undefined } : {}),
      };
      if (segmentsChanged) {
        taskUpdates.segments = segments;
        taskUpdates.startedAt = segments[0].start;
        // 合計は「今の合計 + 開始を動かした分」で求める。区間を足し直すと、完了後に「続きから」再開した作業で
        // 前回の完了時に織り込んだ「時間を加算」の分が消えていた。最初の区間が計測中なら、その経過は
        // 都度数えるので合計は変えない
        // (閉じた区間の長さが変わった分だけ足し引きする。計測中の区間の経過は都度数える)
        taskUpdates.accumulatedMs = Math.max(0, task.accumulatedMs + (closedMs(segments) - closedMs(task.segments)));
      }
      await db.dailyTasks.update(task.id, taskUpdates);
      return { ok: true };
    }

    if (task.status !== "done") {
      await db.dailyTasks.update(task.id, {
        category,
        name,
        note,
        method,
        ...(renamed ? { masterTaskId: undefined } : {}),
      });
      return { ok: true };
    }

    const oldSeconds = Math.round(task.accumulatedMs / 1000);
    let segments = task.segments;
    if ((startedAtOverride !== undefined || endedAtOverride !== undefined) && segments.length > 0) {
      // 一時停止を挟んで区間が分かれていても、新しい開始より前・終了より後の区間は落とし、またぐ区間は切る
      // (以前は「途中の一時停止区間と矛盾しています」で直せなかった。lib/segmentEdit.ts)
      const retimed = retimeSegments(segments, startedAtOverride, endedAtOverride);
      if (!retimed) {
        return { ok: false, message: "この時刻では保存できません。終了を開始より後の時刻にしてください" };
      }
      segments = retimed;
    }
    const segmentsChanged = segments !== task.segments;
    // 合計は「今の合計 + 区間の長さが変わった分」で求める。区間を足し直すと、完了時に合計へ織り込んだ
    // 「時間を加算」の分が消え、終了を延ばしたのに実績が減る(例: 30分+加算10分で40分の作業の終了を
    // 5分延ばすと35分になっていた)
    const segSum = (list: typeof segments) => list.reduce((sum, s) => sum + ((s.end ?? Date.now()) - s.start), 0);
    const newAccumulatedMs = segmentsChanged ? task.accumulatedMs + (segSum(segments) - segSum(task.segments)) : task.accumulatedMs;
    const newSeconds = segmentsChanged ? Math.round(newAccumulatedMs / 1000) : (actualSeconds ?? oldSeconds);
    const delta = newSeconds - oldSeconds;

    const taskUpdates: Partial<DailyTask> = { category, name, note, method };
    if (segmentsChanged) {
      taskUpdates.segments = segments;
      taskUpdates.accumulatedMs = newAccumulatedMs;
      taskUpdates.startedAt = segments[0].start;
      taskUpdates.endedAt = segments[segments.length - 1].end;
    } else if (delta !== 0) {
      const lastEnd = (task.segments[task.segments.length - 1]?.end ?? task.endedAt ?? Date.now()) + delta * 1000;
      taskUpdates.accumulatedMs = newSeconds * 1000;
      taskUpdates.segments = task.segments.map((s, i) =>
        i === task.segments.length - 1 ? { ...s, end: lastEnd } : s
      );
      taskUpdates.endedAt = lastEnd;
    }
    if (taskUpdates.accumulatedMs !== undefined) {
      // 実績側もこの差分だけ直すので、編集後の合計を「実績へ反映済み」とする
      // (この後「続きから」再開して完了した際、二重に足したり差し引いたりしないように)
      taskUpdates.recordedMs = taskUpdates.accumulatedMs;
      taskUpdates.recordedSegmentCount = (taskUpdates.segments ?? task.segments).length;
    }

    // 作業マスタを持たないまま完了した以前のデータ(トラブル対応など)は、区分・作業名からマスタを探す
    const oldMasterId = await masterIdOfDoneTask(task);
    if (oldMasterId && !task.masterTaskId) taskUpdates.masterTaskId = oldMasterId;
    // 編集前の帰属先(案件・段階・ToDo・手段)で、この作業分が合算されている実績を探す
    const existingOld = oldMasterId ? await findMergeTargetRecord(task.date, oldMasterId, task) : undefined;

    // 開始/終了時刻の直接編集や実績時間の手動変更は、合算元の他インスタンス分まで
    // 正確な区間を再構成できないため、既存のsegmentsは破棄して(定時以降の判定は
    // startedAt〜endedAtによる従来通りの近似に戻す)、ズレたまま残さないようにする
    const clearSegments = delta !== 0 || segmentsChanged;

    // 手段は実績の帰属先の一部(lib/tasks.ts sameAttribution)。同じ日に同じ作業を別々の手段で行った分は
    // 別の実績になっているので、この作業だけ手段を変えた時は、この作業の分を新しい手段の実績へ移す。
    // 以前は合算先の実績の手段を書き換えていたため、同じ実績に合算されているほかの作業まで
    // 手段が変わり、手段別の比較が狂っていた
    const methodChanged = (method?.trim() || undefined) !== (task.method?.trim() || undefined);

    const methodTarget =
      !renamed && methodChanged && existingOld && oldMasterId
        ? await findMergeTargetRecord(task.date, oldMasterId, { ...task, method })
        : undefined;
    // この作業だけの実績で、移す先の実績も無い時は、下の通常の経路で実績の手段をそのまま書き換える
    // (実績を作り直すと、実績に付けたメモや集計からの除外の指定が外れるため)
    if (!renamed && methodChanged && existingOld && oldMasterId && (methodTarget || existingOld.seconds - oldSeconds > 1)) {
      const newEndedAt = taskUpdates.endedAt ?? task.endedAt ?? existingOld.endedAt;
      const newStartedAt = taskUpdates.startedAt ?? task.startedAt ?? existingOld.startedAt;
      const remaining = existingOld.seconds - oldSeconds;
      if (remaining <= 0) await db.records.delete(existingOld.id);
      else await db.records.update(existingOld.id, { seconds: remaining, segments: undefined });
      const target = methodTarget;
      if (target) {
        await db.records.update(target.id, {
          seconds: target.seconds + newSeconds,
          startedAt: Math.min(target.startedAt, newStartedAt),
          endedAt: Math.max(target.endedAt, newEndedAt),
          note,
          segments: undefined,
        });
      } else {
        await db.records.add({
          id: uid(),
          date: task.date,
          category,
          name,
          masterTaskId: oldMasterId,
          seconds: newSeconds,
          startedAt: newStartedAt,
          endedAt: newEndedAt,
          excludedFromStats: false,
          projectId: task.projectId,
          stageId: task.stageId,
          todoTaskId: task.todoTaskId,
          isTrouble: task.isTrouble,
          secondaryProjectIds: task.secondaryProjectIds,
          note,
          method: method?.trim() || undefined,
        });
      }
      await db.dailyTasks.update(task.id, taskUpdates);
      if (delta !== 0) await recomputeEstimateFromRecords(oldMasterId);
      return { ok: true };
    }

    if (!renamed) {
      if (existingOld) {
        await db.records.update(existingOld.id, {
          ...(delta !== 0 ? { seconds: Math.max(0, existingOld.seconds + delta) } : {}),
          note,
          method,
          ...(clearSegments ? { segments: undefined } : {}),
        });
        await updateRecordBoundsAfterEdit(existingOld.id, task, taskUpdates.startedAt, taskUpdates.endedAt);
      }
      await db.dailyTasks.update(task.id, taskUpdates);
      if (delta !== 0 && oldMasterId) await recomputeEstimateFromRecords(oldMasterId);
      return { ok: true };
    }

    if (masterEditMode === "rename") {
      let renameUndo: MasterRenameUndo | undefined;
      if (oldMasterId) {
        // マスタ・実績・本日の作業・テンプレートの名前をまとめて変える(作業マスタタブと同じ lib/master.ts)
        const res = await renameMasterTask(oldMasterId, { category, name });
        if (res.status === "invalid") return { ok: false, message: "区分と作業名を入れてください" };
        if (res.status === "conflict") {
          const target = res.conflictWith;
          const merge = await confirmDialog({
            title: "同じ名前の作業マスタがあります",
            body: `「${target.category} / ${target.name}」にまとめますか。\nこの作業マスタの実績・本日の作業・テンプレートをすべてそちらへ移し、この作業マスタは消します。`,
            okLabel: "まとめる",
          });
          if (!merge) return { ok: false, message: "同じ名前の作業マスタがあるため、名前を変えられません" };
          await mergeMasterTasks(target.id, [oldMasterId]);
          // まとめた先の表記に揃える(表記ゆれの違いを残さない)
          category = target.category;
          name = target.name;
          taskUpdates.category = category;
          taskUpdates.name = name;
          taskUpdates.masterTaskId = target.id;
          showUndoToast(`「${target.category} / ${target.name}」にまとめました`);
        } else if (res.status === "renamed") {
          renameUndo = res.undo;
        }
      }
      if (existingOld) {
        await db.records.update(existingOld.id, {
          ...(delta !== 0 ? { seconds: Math.max(0, existingOld.seconds + delta) } : {}),
          note,
          method,
          ...(clearSegments ? { segments: undefined } : {}),
        });
        await updateRecordBoundsAfterEdit(existingOld.id, task, taskUpdates.startedAt, taskUpdates.endedAt);
      }
      await db.dailyTasks.update(task.id, taskUpdates);
      const masterAfter = (taskUpdates.masterTaskId as string | undefined) ?? oldMasterId;
      if (delta !== 0 && masterAfter) await recomputeEstimateFromRecords(masterAfter);
      if (renameUndo) {
        const u = renameUndo;
        showUndoToast(`作業マスタ「${u.before.category} / ${u.before.name}」を「${u.after.category} / ${u.after.name}」に変えました`, async () => {
          // 名前だけ戻す(その後に変わった行は上書きしない)
          if (!(await undoRenameMasterTask(u))) showUndoToast("その後に変更があったため元に戻せませんでした");
        });
      }
      return { ok: true };
    }

    // relink: 実績ごと別マスタ(既存 or 新規)へ繋ぎ変える
    const newMaster = await findOrCreateMasterTask(category, name, task.estimatedSeconds);
    const newEndedAt = taskUpdates.endedAt ?? task.endedAt ?? Date.now();
    const newStartedAt = taskUpdates.startedAt ?? task.startedAt ?? Date.now();
    if (existingOld) {
      const remaining = existingOld.seconds - oldSeconds;
      if (remaining <= 0) await db.records.delete(existingOld.id);
      else await db.records.update(existingOld.id, { seconds: remaining, segments: undefined });
    }
    const existingNew = await findMergeTargetRecord(task.date, newMaster.id, { ...task, method });
    if (existingNew) {
      await db.records.update(existingNew.id, {
        seconds: existingNew.seconds + newSeconds,
        startedAt: Math.min(existingNew.startedAt, newStartedAt),
        endedAt: Math.max(existingNew.endedAt, newEndedAt),
        note,
        method,
        todoTaskId: existingNew.todoTaskId ?? task.todoTaskId,
        segments: undefined,
      });
    } else {
      await db.records.add({
        id: uid(),
        date: task.date,
        category,
        name,
        masterTaskId: newMaster.id,
        seconds: newSeconds,
        startedAt: newStartedAt,
        endedAt: newEndedAt,
        excludedFromStats: false,
        projectId: task.projectId,
        stageId: task.stageId,
        todoTaskId: task.todoTaskId,
        isTrouble: task.isTrouble,
        note,
        method,
      });
    }
    taskUpdates.masterTaskId = newMaster.id;
    await db.dailyTasks.update(task.id, taskUpdates);
    if (oldMasterId) await recomputeEstimateFromRecords(oldMasterId);
    await recomputeEstimateFromRecords(newMaster.id);
    return { ok: true };
  }

  // 本日の作業カードから直接お気に入りを付け外しする。まだ作業マスタに紐づいていない
  // （自由入力の突発作業など）場合は、その場でマスタを見つける/作成してから紐づける
  async function toggleTaskFavorite(task: DailyTask) {
    let masterId = task.masterTaskId;
    if (!masterId) {
      const master = await findOrCreateMasterTask(task.category, task.name, task.estimatedSeconds);
      masterId = master.id;
      await db.dailyTasks.update(task.id, { masterTaskId: masterId });
    }
    const master = await db.masterTasks.get(masterId);
    if (!master) return;
    await db.masterTasks.update(masterId, { isFavorite: !master.isFavorite });
  }

  // カレンダー予定インポートで登録された作業(scheduledTime)について、その時刻になっても
  // 自動的に差し込み開始しないようにする/元に戻す。時刻の目安表示自体は残す
  async function toggleAutoStart(task: DailyTask) {
    await db.dailyTasks.update(task.id, { autoStartDisabled: !task.autoStartDisabled });
  }

  // この作業カードに紐づく元のTodoタスクを完了にする（繰り返しタスクは次回期日に進む）。「元に戻す」付き
  async function completeLinkedTodo(todoTaskId: string) {
    const todoTask = todoTaskMap.get(todoTaskId);
    if (!todoTask) return;
    await completeTodoWithUndoToast(todoTask, date);
  }

  // 未完了の段階が残る案件を完了にしようとしたときの確認
  const [projectCascade, setProjectCascade] = useState<ProjectCascade | null>(null);

  // 確認を挟む代わりに、すぐ完了にして「元に戻す」を出す
  async function completeLinkedProjectNow(project: ProjectItem) {
    const r = await setProjectCompleted(project.id, true);
    if (!r) return;
    fireConfetti();
    showUndoToast(`案件「${project.title}」を完了にしました`, r.undo);
  }

  // 段階に紐付かず案件に直接追加された作業カードから、案件そのものを完了/未完了に切り替える
  async function toggleLinkedProjectComplete(project: ProjectItem) {
    if (project.completedAt) {
      await setProjectCompleted(project.id, false);
      return;
    }
    if (openStageTitles(project).length > 0) {
      setProjectCascade({ step: "openStages", projectId: project.id });
      return;
    }
    await completeLinkedProjectNow(project);
  }

  async function deleteTask(task: DailyTask) {
    // 確認を挟む代わりに、すぐ消して「元に戻す」を出す(押し間違えても戻せ、毎回の確認の手間もない)。
    // 計測した時間がある作業は、消すとその時間が実績に残らないことも一言添える
    const snapshot = (await db.dailyTasks.get(task.id)) ?? task;
    // 「続きから」再開した作業は、前回までの分(recordedMs)が実績に入っているので消えない。消えるのは続きの分だけ
    const recordedMs = snapshot.recordedMs ?? 0;
    const lostMs = Math.max(0, segmentsAccumulatedMs(snapshot, Date.now()) - recordedMs);
    await db.dailyTasks.delete(task.id);
    // 元に戻すの通知が消えた後でも、ゴミ箱から戻せるようにする
    const trashId = await putInTrash("dailyTask", `作業「${workLabel(task)}」（${shortDateLabel(task.date)}）`, { dailyTasks: [snapshot] });
    const lostPart = lostMs >= 60_000 ? `${recordedMs > 0 ? "続きに" : ""}計測した${formatHms(Math.round(lostMs / 1000))}も消えました` : "";
    const keptPart = recordedMs > 0 ? `前回までの${formatHms(Math.round(recordedMs / 1000))}は実績に残ります` : "";
    const note = [lostPart, keptPart].filter(Boolean).join("。");
    showUndoToast(
      `「${workLabel(task)}」を削除しました${note ? `（${note}）` : ""}`,
      async () => {
        // ゴミ箱から既に戻していたら何もしない
        if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
        // 同じIDの作業がもう作り直されていたら、古い控えで上書きしない
        if (!(await db.dailyTasks.get(snapshot.id))) {
          await db.dailyTasks.put(snapshot);
          if (trashId) await deleteFromTrash(trashId);
        }
      },
      8000
    );
  }

  // 完了済みの作業を、本日の作業リストから削除する(必要に応じて紐づく実績・作業マスタも
  // あわせて削除する)。同じ区分/作業名の実績は日付ごとに1件へ合算されているため、
  // この作業インスタンス分の秒数だけ差し引く(合算後0以下になれば実績ごと削除する)
  async function deleteCompletedTask(task: DailyTask, deleteRecord: boolean, deleteMaster: boolean) {
    const taskSnapshot = { ...task };
    let recordSnapshot: WorkRecord | undefined;
    let masterSnapshot: MasterTask | undefined;

    // 作業マスタを持たないまま完了した以前のデータ(トラブル対応など)は、区分・作業名からマスタを探す
    const masterId = await masterIdOfDoneTask(task);
    const existing = masterId ? await findMergeTargetRecord(task.date, masterId, task) : undefined;
    const taskSeconds = Math.round(task.accumulatedMs / 1000);

    await db.dailyTasks.delete(task.id);

    if (deleteRecord && existing) {
      recordSnapshot = { ...existing };
      const remaining = existing.seconds - taskSeconds;
      if (remaining <= 0) {
        await db.records.delete(existing.id);
      } else {
        // この作業の計測区間は分かっているので、実績の区間からそれだけを取り除く(以前は区間を丸ごと
        // 捨てていたため、同じ日に同じ作業を何度もした日は、定時以降の集計などが開始〜終了の近似になっていた)。
        // 取り除けない(区間が一致しない)時だけ、従来どおり区間を捨てる
        const mine = new Set(task.segments.filter((sg) => sg.end !== undefined).map((sg) => `${sg.start}-${sg.end}`));
        const rest = existing.segments?.filter((sg) => !mine.has(`${sg.start}-${sg.end}`));
        const removedAll = !!existing.segments && rest !== undefined && existing.segments.length - rest.length === mine.size && rest.length > 0;
        await db.records.update(
          existing.id,
          removedAll
            ? {
                seconds: remaining,
                segments: rest,
                startedAt: Math.min(...rest!.map((sg) => sg.start)),
                endedAt: Math.max(...rest!.map((sg) => sg.end ?? sg.start)),
              }
            : { seconds: remaining, segments: undefined }
        );
      }
    }

    let deletedMaster: DeletedMaster | undefined;
    if (deleteMaster && masterId) {
      // テンプレートの紐付けも一緒に外す(lib/master.ts)。戻す時はrestoreDeletedMasterTaskで紐付けごと戻す
      deletedMaster = await deleteMasterTask(masterId);
      masterSnapshot = deletedMaster?.master;
    } else if (deleteRecord && existing && masterId) {
      await recomputeEstimateFromRecords(masterId);
    }

    const parts = ["本日の作業"];
    if (deleteRecord && existing) parts.push("実績");
    if (deleteMaster && masterSnapshot) parts.push("作業マスタ");
    // ゴミ箱にも入れる。実績は丸ごと消した時だけ行を入れる(差し引いただけの実績は残っているので、戻す時に上書きしない)。
    // 作業マスタは deleteMasterTask が別にゴミ箱へ入れているので、ここには入れない(二重にしない)
    const recordGone = !!recordSnapshot && !(await db.records.get(recordSnapshot.id));
    const trashId = await putInTrash(
      "dailyTask",
      `作業「${workLabel(task)}」（${shortDateLabel(task.date)}）${deleteRecord && existing && !recordGone ? "※実績から差し引いた分は戻りません" : ""}`,
      {
        dailyTasks: [taskSnapshot],
        records: recordGone && recordSnapshot ? [recordSnapshot] : [],
      }
    );
    showUndoToast(`「${workLabel(task)}」の${parts.join("・")}を削除しました`, async () => {
      // ゴミ箱から既に戻していたら、実績へ秒数を二重に足さない
      if (await isTrashItemGone(trashId)) return showUndoToast(TRASH_ALREADY_RESTORED_MESSAGE);
      if (trashId) await deleteFromTrash(trashId);
      // 「元に戻す」は操作の履歴から、しばらく経ってからでも押せる。削除した時点の控えで丸ごと
      // 上書きすると、その後に同じ実績へ入った分(別の作業の完了・時刻の編集など)が消えるため、
      // 実績が残っていればこの作業の分だけを足し戻す。控えから戻すのは、実績が無くなっている時だけ
      await db.transaction("rw", db.dailyTasks, db.records, db.masterTasks, async () => {
        if (await db.dailyTasks.get(taskSnapshot.id)) return;
        await db.dailyTasks.add(taskSnapshot);
        if (recordSnapshot) {
          // 実績ごと消した後に、同じ作業の完了で実績が作り直されていれば、そちらへ足し戻す(同じ帰属先の実績を2件にしない)
          const current =
            (await db.records.get(recordSnapshot.id)) ?? (masterId ? await findMergeTargetRecord(task.date, masterId, task) : undefined);
          if (!current) {
            await db.records.put(recordSnapshot);
          } else {
            const mine = task.segments.filter((sg) => sg.end !== undefined);
            await db.records.update(current.id, {
              seconds: current.seconds + taskSeconds,
              startedAt: Math.min(current.startedAt, task.startedAt ?? recordSnapshot.startedAt),
              endedAt: Math.max(current.endedAt, task.endedAt ?? recordSnapshot.endedAt),
              // 区間を持つ実績には、この作業の区間も戻す(区間を捨てた実績は捨てたまま)
              ...(current.segments ? { segments: [...current.segments, ...mine].sort((a, b) => a.start - b.start) } : {}),
            });
          }
        }
      });
      // 作業マスタは、同じIDのものが既にあれば上書きしない(戻すまでの間に直した内容を消さないように)
      if (deletedMaster) await restoreDeletedMasterTask(deletedMaster);
      if (deleteRecord && existing && masterId && !deleteMaster) {
        await recomputeEstimateFromRecords(masterId);
      }
    });
  }

  // 未着手(pending)の作業カードをドラッグ&ドロップで並べ替える。計測中・完了は表示上
  // 常に上/下に固定されるため、同じ未着手グループ内での並べ替えのみを対象にする
  async function reorderPendingTask(draggedId: string, targetId: string) {
    if (draggedId === targetId || !tasks) return;
    const group = tasks.filter((t) => t.status === "pending" && !t.isProvisional).sort((a, b) => a.order - b.order);
    const fromIdx = group.findIndex((t) => t.id === draggedId);
    const toIdx = group.findIndex((t) => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const reordered = [...group];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    await Promise.all(reordered.map((t, i) => db.dailyTasks.update(t.id, { order: i })));
  }

  // スマホの「上へ」「下へ」(ドラッグの代わり)。並べ替えはドラッグと同じ reorderPendingTask を通す
  const pendingOrderIds = useMemo(
    () => (tasks ?? []).filter((t) => t.status === "pending" && !t.isProvisional).sort((a, b) => a.order - b.order).map((t) => t.id),
    [tasks]
  );
  async function movePendingTask(task: DailyTask, dir: -1 | 1) {
    const idx = pendingOrderIds.indexOf(task.id);
    const target = pendingOrderIds[idx + dir];
    if (idx < 0 || !target) return;
    await reorderPendingTask(task.id, target);
  }

  // 完了した作業を時刻で2つに分ける(lib/provisionalSplit.ts)。「元に戻す」はその後に変わっていれば戻さない
  async function splitDoneTask(task: DailyTask, atMs: number, second?: SplitSecondPart): Promise<TaskEditResult> {
    const r = await splitDoneDailyTask(task.id, atMs, second);
    if (r.status !== "ok") return { ok: false, message: r.message };
    setSplittingTask(null);
    showUndoToast(`「${workLabel(task)}」を${formatClock(atMs)}で2つに分けました`, async () => {
      if (!(await undoDoneTaskEdit(r.undo))) showUndoToast(UNDO_FINISH_STALE_MESSAGE);
    });
    return { ok: true };
  }

  // 同じ日の完了した作業2つを1つにまとめる
  async function mergeDoneTask(task: DailyTask, otherId: string, nameFrom: "keep" | "other"): Promise<TaskEditResult> {
    const other = tasksOfDay(task.date).find((t) => t.id === otherId);
    const r = await mergeDoneDailyTasks(task.id, otherId, nameFrom);
    if (r.status !== "ok") return { ok: false, message: r.message };
    setMergingTask(null);
    const label = nameFrom === "other" && other ? workLabel(other) : workLabel(task);
    showUndoToast(`「${label}」に1つにまとめました`, async () => {
      if (!(await undoDoneTaskEdit(r.undo))) showUndoToast(UNDO_FINISH_STALE_MESSAGE);
    });
    return { ok: true };
  }

  // 完了ガントのドラッグで時刻を直す(今日・過去の日どちらも)
  async function commitGanttTimes(task: DailyTask, startedAt: number, endedAt: number) {
    // ドラッグのたびに確認は出さず、すぐ反映して「元に戻す」を出す。戻せるよう、直す前の作業を控える
    const before = (await db.dailyTasks.get(task.id)) ?? task;
    const result = await applyTaskEdit(task, task.category, task.name, undefined, task.note, task.method, startedAt, endedAt);
    if (!result.ok) {
      showUndoToast(result.message);
      return;
    }
    const after = await db.dailyTasks.get(task.id);
    showUndoToast(`「${workLabel(task)}」の時刻を ${formatClock(startedAt)}〜${formatClock(endedAt)} に変更しました`, async () => {
      // 履歴からは後になってからでも押せる。今の作業を読み直し、今回の変更のままの時だけ戻す
      // (その後に時刻や時間を直していたら、古い時刻で上書きしない)
      const now = await db.dailyTasks.get(task.id);
      if (!now || !after) return;
      if (
        now.status !== "done" ||
        now.startedAt !== after.startedAt ||
        now.endedAt !== after.endedAt ||
        now.accumulatedMs !== after.accumulatedMs
      ) {
        showUndoToast(`「${workLabel(task)}」はその後に変更されているため、時刻を元に戻しませんでした`);
        return;
      }
      if (before.startedAt == null || before.endedAt == null) return;
      // 実績(同じ日の同じ作業の合算)は、控えで上書きせず、変更の時と同じ経路で差分だけ直す
      const undone = await applyTaskEdit(now, now.category, now.name, undefined, now.note, now.method, before.startedAt, before.endedAt);
      if (!undone.ok) {
        showUndoToast(undone.message);
        return;
      }
      // 一時停止を挟んだ作業は、変更で落とした区間が上の戻しでは1本につながり、止めていた間まで
      // 時間に入ってしまう。区間を元の形に戻し、実績には食い違った分だけを足し引きする
      const restored = await db.dailyTasks.get(task.id);
      if (!restored || JSON.stringify(restored.segments) === JSON.stringify(before.segments)) return;
      const diffSeconds = Math.round(before.accumulatedMs / 1000) - Math.round(restored.accumulatedMs / 1000);
      await db.dailyTasks.update(task.id, {
        segments: before.segments,
        accumulatedMs: before.accumulatedMs,
        recordedMs: before.accumulatedMs,
        recordedSegmentCount: before.segments.length,
      });
      if (diffSeconds === 0) return;
      const masterId = await masterIdOfDoneTask(restored);
      const record = masterId ? await findMergeTargetRecord(restored.date, masterId, restored) : undefined;
      if (!record || !masterId) return;
      await db.records.update(record.id, { seconds: Math.max(0, record.seconds + diffSeconds) });
      await recomputeEstimateFromRecords(masterId);
    });
  }

  async function pauseTask(task: DailyTask) {
    await pauseDailyTask(task);
  }

  // ミニ表示の窓からの操作(一時停止・終了・詳細)を、本体の画面と同じ処理で行う。
  // 窓は触った時点の最新の状態で動かすため、毎回DBから作業を読み直し、計測中でなければ何もしない
  const miniHandlerRef = useRef<(cmd: MiniCommand) => Promise<void>>(async () => {});
  miniHandlerRef.current = async (cmd) => {
    const task = await db.dailyTasks.get(cmd.taskId);
    if (!task || task.date !== date) return;
    if (cmd.kind === "detail") setEditingTask(task);
    else if (task.status === "running") await (cmd.kind === "pause" ? pauseTask(task) : finishTask(task));
  };
  useEffect(() => {
    const on = (e: Event) => void miniHandlerRef.current((e as CustomEvent<MiniCommand>).detail);
    window.addEventListener(MINI_COMMAND_EVENT, on);
    return () => window.removeEventListener(MINI_COMMAND_EVENT, on);
  }, []);

  // 強制ストップされた休憩帯を、「実は移動やミーティングで作業していた」として後から
  // 既存の作業へ割り当てる。休憩帯の開始〜終了を1つの実働区間として追加し、その分だけ
  // 計測時間を増やす(現在計測中の区間があってもそれは含めず、確定済みの区間だけを再集計する)
  async function assignBreakTimeToTask(task: DailyTask, range: BreakRange) {
    const startMs = timeToMsOfDay(date, range.start);
    const endMs = timeToMsOfDay(date, range.end);
    const cur = (await db.dailyTasks.get(task.id)) ?? task;
    // 「続きから」再開した作業は、反映済みの区間の並びを崩さずに足す(全体を並べ直すと二重に数えていた)
    const segments = appendSegmentsKeepingRecorded(cur, [{ start: startMs, end: endMs }]);
    // 合計は今の合計に休憩帯の長さを足す(区間を足し直すと、合計に織り込み済みの「時間を加算」の分が消える)
    const accumulatedMs = cur.accumulatedMs + Math.max(0, endMs - startMs);
    await db.dailyTasks.update(cur.id, {
      segments,
      accumulatedMs,
      startedAt: Math.min(cur.startedAt ?? startMs, startMs),
      // 時間を持った未着手は一時停止にする(未着手のままだと、テンプレートで作り直す時に消えていた)
      ...(cur.status === "pending" ? { status: "paused" as const, stoppedAt: endMs } : {}),
    });
    setBreakAssignRange(null);
  }

  // 同様に、その場で新しい作業として登録した上で休憩帯の時間を割り当てる
  async function assignBreakTimeToNewTask(category: string, workName: string, range: BreakRange) {
    const startMs = timeToMsOfDay(date, range.start);
    const endMs = timeToMsOfDay(date, range.end);
    const count = (await db.dailyTasks.where("date").equals(date).toArray()).length;
    const task: DailyTask = {
      id: uid(),
      date,
      order: count,
      category,
      name: workName,
      estimatedSeconds: 0,
      status: "paused",
      segments: [{ start: startMs, end: endMs }],
      accumulatedMs: endMs - startMs,
      startedAt: startMs,
      isSpontaneous: true,
    };
    await db.dailyTasks.add(task);
    setBreakAssignRange(null);
  }

  // 作業を完了にせず、計測時間だけを加算する。segmentsとは独立したmanualAdjustmentMsとして
  // 保持し、一時停止・終了時にsegments合計で上書きされて消えてしまわないようにする
  async function addTimeToTask(task: DailyTask, seconds: number) {
    if (seconds <= 0) return;
    await db.dailyTasks.update(task.id, { manualAdjustmentMs: (task.manualAdjustmentMs ?? 0) + seconds * 1000 });
    setAddTimeTask(null);
  }

  // 作業を完了として確定する。同日・同じマスタの実績が既にあれば合算する
  // 完了の確定と実績への反映はlib/tasks.tsのfinishDailyTaskに一本化している。
  // ここではこの画面固有の後処理(タブ切り替え・超過通知の解除)だけを行う
  // 戻り値: 実際に完了させたか(連打などで既に完了済みだった場合はfalse)
  async function commitFinish(task: DailyTask, options?: FinishDailyTaskOptions): Promise<boolean> {
    if (!(await finishDailyTask(task, options))) return false;
    // 放置検知・位置情報による無人での自動打ち切りもここを通るが、それらは今まさに
    // 完了操作をしたわけではないので、タブ切り替えの対象から外す(仮計測は必ず該当する)
    // 灯りの書記では一頁(実行中)のままにする(一頁の「つぎ」と完了の判子から次を選べるので、予定タブへ移らない)
    if (!task.isProvisional && !akariLayout) {
      // 完了させたら、次に何をするか選びやすいよう「予定」タブに切り替える
      setTaskViewTab("pending");
    }
    if (overrunTask?.id === task.id) setOverrunTask(null);
    return true;
  }

  // 案件の段階・案件(段階なし直付け)・ToDoのいずれかから追加された作業を完了させた場合、
  // その紐づく先自体も完了とみなせるか確認する（まだ続く場合は確認せず、作業時間の記録だけ残す）。
  // 1つの作業が複数(例: 段階作業がToDoからも反映されている)に該当する場合は、
  // confirmQueueで1つずつ順番に確認する
  function queueLinkedCompletionConfirms(task: DailyTask) {
    const queue: LinkedCompletionConfirm[] = [];
    if (task.stageId && task.projectId) {
      const project = projectMap.get(task.projectId);
      const stage = project?.stages?.find((s) => s.id === task.stageId);
      if (stage && !isStageDone(stage)) queue.push({ kind: "stage", task });
    } else if (task.projectId) {
      const project = projectMap.get(task.projectId);
      if (project && !project.completedAt) queue.push({ kind: "project", task });
    }
    // 段階の作業で、紐づくToDoがその案件の元になったToDo(ToDo→案件に反映したもの)なら、段階を1つ終えただけで
    // 元のToDo全体の完了を尋ねない(案件が完了した時に、元のToDoも完了にするか別に尋ねる)。
    // 案件とは別のToDoに紐づいている時は、段階→ToDoの順に1つずつ尋ねる
    if (task.todoTaskId) {
      const todo = todoTaskMap.get(task.todoTaskId);
      const isProjectOrigin = !!task.stageId && !!todo?.projectId && todo.projectId === task.projectId;
      if (todo && !todo.completed && !isProjectOrigin) queue.push({ kind: "todo", task });
    }
    if (queue.length > 0) setConfirmQueue((q) => [...q, ...queue]);
  }

  // endAtOverride: 止め忘れていた場合に、計測中セグメントを閉じる実際の終了時刻を
  // 現在時刻の代わりに指定する(FinishAtDialogから)
  async function finishTask(task: DailyTask, endAtOverride?: number) {
    // 2回目の「終了」(連打)では、紐づく先の確認や中断作業の再開を繰り返さない
    if (!(await commitFinish(task, { endAtMs: endAtOverride }))) return;
    await afterFinish(task);
  }

  // 「終了」の後処理: 紐づく先(段階・案件・ToDo)の完了確認と、中断していた作業の自動再開。
  // 灯りの書記の止め忘れの下書きを確定した時(lib/akari/apply.ts acceptForgotStop)も、同じ後処理をここで行う
  async function afterFinish(task: DailyTask) {
    queueLinkedCompletionConfirms(task);
    // トラブル対応・予定の自動差し込みなどで中断した作業（仮計測含む、複数ある場合も全て）を自動的に再開する
    if (task.resumeTaskIds && task.resumeTaskIds.length > 0) {
      for (const id of task.resumeTaskIds) {
        const target = await db.dailyTasks.get(id);
        if (target && target.status === "paused") {
          await startTask(target);
        }
      }
    }
  }

  // 仮計測タスクを、本日の作業に既に登録されている作業に割り当てる。
  // 未計測だった区間の開始時刻から、そのままその作業の計測として続ける
  // （一時停止中だった場合は、その時間が計測に加算される形になる）
  async function resolveProvisionalToExisting(targetId: string) {
    if (!provisionalTask) return;
    const target = tasks?.find((t) => t.id === targetId);
    if (!target) return;
    const p = provisionalTask;
    // 仮計測の実際の区間(止まっていた間を除く)をそのまま引き継ぐ。以前は仮計測の開始から1区間で
    // 計測し直していたため、仮計測が一時停止していた間のほかの作業の時間と重なって二重に数えていた
    const { closed, openStart } = provisionalCarry(p.segments);
    if (target.status === "done") {
      if (openStart === null) {
        // 止まっている仮計測は、その時間だけを完了した作業の記録として付ける
        await db.dailyTasks.delete(p.id);
        await recordProvisionalPart({ kind: "existing", taskId: target.id }, closed);
        setTaskViewTab("done");
        return;
      }
      // 完了済みの作業を選んだ場合は、restartCompletedTaskと同様に完了記録は
      // そのまま残し、新しいインスタンスを追加してそちらへ仮計測分を合算する
      const estimatedSeconds = await computeRemainingEstimatedSeconds(date, target.category, target.name, target.estimatedSeconds);
      await db.transaction("rw", db.dailyTasks, async () => {
        await insertRunningTask(target.category, target.name, estimatedSeconds, target.masterTaskId, openStart, { ...dailyTaskLinksOf(target), hasPlan: target.hasPlan }, closed);
        await db.dailyTasks.delete(p.id);
      });
      setTaskViewTab("running");
      return;
    }
    // 対象作業を再開してから仮計測タスクを消すまでの間、両方が「計測中」に
    // 見える瞬間ができないよう、ひとつのトランザクションでまとめて処理する
    await db.transaction("rw", db.dailyTasks, async () => {
      await carryProvisionalInto(target.id, p.segments, p.manualAdjustmentMs ?? 0);
      await db.dailyTasks.delete(p.id);
    });
    setTaskViewTab("running");
  }

  // 仮計測の区間を、未着手・一時停止中の作業へ実際の区間のまま足す。仮計測が計測中なら、
  // その作業が続きを計測する(計測中の区間の始まりから)。止まっていれば一時停止のまま時間だけ足す
  async function carryProvisionalInto(targetId: string, segs: TimeSegment[], manualMs = 0) {
    const t = await db.dailyTasks.get(targetId);
    if (!t) return;
    const { closed, openStart } = provisionalCarry(segs);
    // 割り当て先が既に計測中なら、計測中の区間を2つにしない(閉じた区間だけ足す)
    const startOpen = openStart !== null && t.status !== "running";
    const added = startOpen ? [...closed, { start: openStart! }] : closed;
    if (added.length === 0 && manualMs === 0) return;
    const first = added[0]?.start ?? t.startedAt;
    const lastClosedEnd = closed[closed.length - 1]?.end;
    const running = startOpen || t.status === "running";
    const isRetroactive = startOpen && openStart! < Date.now() - 5000;
    await db.dailyTasks.update(t.id, {
      segments: appendSegmentsKeepingRecorded(t, added),
      accumulatedMs: t.accumulatedMs + closedSegmentsMs(closed),
      ...(manualMs ? { manualAdjustmentMs: (t.manualAdjustmentMs ?? 0) + manualMs } : {}),
      status: running ? "running" : "paused",
      ...(first !== undefined ? { startedAt: Math.min(t.startedAt ?? first, first) } : {}),
      ...(!running && lastClosedEnd !== undefined ? { stoppedAt: Math.max(t.stoppedAt ?? lastClosedEnd, lastClosedEnd) } : {}),
      ...(isRetroactive ? { overrunPromptShown: true, overrunPromptDismissedAt: Date.now() } : {}),
    });
  }

  // 仮計測タスクを、新しい作業（マスタ選択 or 自由入力 or トラブル対応）として確定する。
  // 計測はそのまま継続する
  async function resolveProvisionalAsNew(
    category: string,
    name: string,
    estimatedSeconds: number,
    masterTaskId: string | undefined,
    hasPlan: boolean,
    isTrouble?: boolean
  ) {
    if (!provisionalTask) return;
    await db.dailyTasks.update(provisionalTask.id, {
      category,
      name,
      estimatedSeconds: hasPlan ? estimatedSeconds : 0,
      hasPlan,
      masterTaskId,
      isProvisional: false,
      ...(isTrouble ? { isTrouble: true } : {}),
    });
    setTaskViewTab("running");
  }

  // 仮計測の一部(閉じた区間)を、割り当て先の作業の時間として記録する。
  //  - 未着手・一時停止中・計測中の作業: その作業に区間を足す(未着手・一時停止中なら一時停止にし、続きは後でその作業として計る)
  //  - 完了した作業・新しい作業: その作業として完了の記録を1つ作る(同じ日・同じ帰属先の実績に合算される)
  async function recordProvisionalPart(target: ProvisionalTarget, segs: TimeSegment[]) {
    if (segs.length === 0) return;
    const spanMs = closedSegmentsMs(segs);
    const first = segs[0].start;
    const last = segs[segs.length - 1].end!;
    if (target.kind === "existing") {
      const t = await db.dailyTasks.get(target.taskId);
      if (!t) return;
      // 前半と後半に同じ作業を選んだ時は、後半で計測中になったその作業へ前半も足す(計測中のまま)
      if (t.status === "pending" || t.status === "paused" || t.status === "running") {
        await db.dailyTasks.update(t.id, {
          segments: appendSegmentsKeepingRecorded(t, segs),
          accumulatedMs: t.accumulatedMs + spanMs,
          status: t.status === "running" ? "running" : "paused",
          startedAt: Math.min(t.startedAt ?? first, first),
          stoppedAt: Math.max(t.stoppedAt ?? last, last),
        });
        return;
      }
    }
    const src =
      target.kind === "existing"
        ? await db.dailyTasks.get(target.taskId)
        : undefined;
    const category = target.kind === "existing" ? src!.category : target.category;
    const name = target.kind === "existing" ? src!.name : target.name;
    const masterTaskId =
      target.kind === "existing" ? src!.masterTaskId : (target.masterTaskId ?? (await findOrCreateMasterTask(category, name, target.estimatedSeconds)).id);
    const part: DailyTask = {
      id: uid(),
      date,
      order: await db.dailyTasks.where("date").equals(date).count(),
      masterTaskId,
      category,
      name,
      estimatedSeconds: target.kind === "existing" ? src!.estimatedSeconds : target.hasPlan ? target.estimatedSeconds : 0,
      hasPlan: target.kind === "existing" ? src!.hasPlan : target.hasPlan,
      // 計測中として置くと、完了にするまでの一瞬に自動の処理が反応するため、閉じた区間の一時停止で置いてから完了にする
      status: "paused",
      segments: segs,
      accumulatedMs: spanMs,
      startedAt: first,
      stoppedAt: last,
      isSpontaneous: true,
      ...(src ? dailyTaskLinksOf(src) : {}),
      ...(target.kind === "new" && target.isTrouble ? { isTrouble: true } : {}),
    };
    await db.dailyTasks.add(part);
    await finishDailyTask(part, { segments: segs, startedAt: first, endAtMs: last });
  }

  // 仮計測を「完了した作業」などとして記録し、計測をやめる(再開して続けるのではなく、その時間だけ付ける)
  async function resolveProvisionalRecordAs(target: ProvisionalTarget) {
    if (!provisionalTask) return;
    const p = provisionalTask;
    await db.dailyTasks.delete(p.id);
    await recordProvisionalPart(target, closeSegmentsAt(p.segments, Date.now()));
    setTaskViewTab("done");
  }

  // 仮計測を splitAt で2つに分け、前半と後半を別々の作業に割り当てる。
  // 後半は「その作業で計測を続ける」「今で終えて記録する」「未割り当てのまま続ける」から選ぶ
  async function resolveProvisionalSplit(splitAt: number, firstTarget: ProvisionalTarget, second: ProvisionalSecondHalf) {
    if (!provisionalTask) return;
    const p = provisionalTask;
    const { before, after } = splitSegmentsAt(p.segments, splitAt);
    if (second.mode === "provisional") {
      // 先に仮計測の側を後半だけにしてから前半を記録する(前半の記録中に、仮計測が前半も含んだまま見えないように)
      await db.dailyTasks.update(p.id, { segments: after, startedAt: after[0]?.start ?? splitAt, accumulatedMs: closedSegmentsMs(after) });
      await recordProvisionalPart(firstTarget, before);
      return;
    }
    if (second.mode === "finish") {
      await db.dailyTasks.delete(p.id);
      await recordProvisionalPart(firstTarget, before);
      await recordProvisionalPart(second.target, closeSegmentsAt(after, Date.now()));
      setTaskViewTab("done");
      return;
    }
    // 後半はその作業として計測を続ける
    const target = second.target;
    if (target.kind === "new") {
      await db.dailyTasks.update(p.id, {
        segments: after,
        startedAt: after[0]?.start ?? splitAt,
        accumulatedMs: closedSegmentsMs(after),
        category: target.category,
        name: target.name,
        estimatedSeconds: target.hasPlan ? target.estimatedSeconds : 0,
        hasPlan: target.hasPlan,
        masterTaskId: target.masterTaskId,
        isProvisional: false,
        ...(target.isTrouble ? { isTrouble: true } : {}),
      });
    } else {
      const t = tasks?.find((x) => x.id === target.taskId);
      if (!t) return;
      if (t.status === "done") {
        // 完了した作業を続ける場合は、完了の記録は残して新しく計測を始める(完了した作業の「もう一度開始」と同じ)
        const estimatedSeconds = await computeRemainingEstimatedSeconds(date, t.category, t.name, t.estimatedSeconds);
        const { closed, openStart } = provisionalCarry(after);
        await db.transaction("rw", db.dailyTasks, async () => {
          await db.dailyTasks.delete(p.id);
          if (openStart !== null) {
            await insertRunningTask(t.category, t.name, estimatedSeconds, t.masterTaskId, openStart, { ...dailyTaskLinksOf(t), hasPlan: t.hasPlan }, closed);
          }
        });
        // 仮計測が止まっていた(後半に計測中の区間が無い)なら、後半は完了の記録として付ける
        if (openStart === null) await recordProvisionalPart({ kind: "existing", taskId: t.id }, closed);
      } else {
        await db.transaction("rw", db.dailyTasks, async () => {
          await db.dailyTasks.delete(p.id);
          await carryProvisionalInto(t.id, after, p.manualAdjustmentMs ?? 0);
        });
      }
    }
    await recordProvisionalPart(firstTarget, before);
    setTaskViewTab("running");
  }

  // 割り当てずに「未分類」の実績としてそのまま終了する
  async function resolveProvisionalFinish() {
    if (!provisionalTask) return;
    await finishTask(provisionalTask);
  }

  // 計測し忘れた場合に、実際の所要時間を直接入力して終了する
  async function manualFinish(task: DailyTask, manualSeconds: number) {
    if (manualSeconds <= 0) return;
    const nowMs = Date.now();
    const startedAt = nowMs - manualSeconds * 1000;
    const segments: TimeSegment[] = [{ start: startedAt, end: nowMs }];
    await commitFinish(task, { segments, startedAt });
    queueLinkedCompletionConfirms(task);
  }

  // 体調を記録する。その時点で計測中の作業があれば一緒に紐付けて残す
  async function logCondition(level: string) {
    const runningTask = (tasks ?? []).find((t) => t.status === "running");
    const nowMs = Date.now();
    await db.conditionLogs.add({
      id: uid(),
      date,
      time: formatClock(nowMs),
      loggedAt: nowMs,
      level,
      category: runningTask?.category,
      name: runningTask?.name,
    });
  }

  // 完了した作業の実際の作業時間中に記録されていた体調ログを返す（複数あれば最後のもの）。
  // この作業「専用」の記録があるかどうかの判定に使う（編集時に上書き対象を決めるため）。
  // 終了時刻ちょうどは次の作業の開始時刻と一致し得るため、終了側は含めない
  // （境界の記録がどちらの作業のものか曖昧にならないようにする）
  function taskOwnConditionLog(task: DailyTask) {
    if (!task.startedAt || !task.endedAt) return null;
    const matches = (conditionLogs ?? []).filter(
      (log) => log.loggedAt >= task.startedAt! && log.loggedAt < task.endedAt!
    );
    return matches.length > 0 ? matches[matches.length - 1] : null;
  }

  // 表示用の体調レベル。その作業専用の記録があればそれを、無ければ集計(生産性分析等)と
  // 同じ「繰り越し」ロジックで、直前までに記録されていた体調を表示する
  function taskDisplayConditionLevel(task: DailyTask): string | null {
    const own = taskOwnConditionLog(task);
    if (own) return own.level;
    if (!task.startedAt || !task.endedAt) return null;
    return dominantConditionLevel(conditionLogs ?? [], task.date, task.startedAt, task.endedAt);
  }

  // 完了した作業に体調を記録/変更する。その作業専用の体調ログが既にあればそれを書き換え、
  // 無ければ（繰り越し表示中でも）新しくその作業専用の記録を作業終了時刻で追加する
  // （直前の作業から繰り越されている共有ログ自体は書き換えない）
  async function setTaskCondition(task: DailyTask, level: string) {
    const existing = taskOwnConditionLog(task);
    if (existing) {
      await db.conditionLogs.update(existing.id, { level });
    } else {
      // 開始・終了ちょうどの時刻だと、隣接する作業の境界時刻と一致してしまい、
      // どちらの作業の記録か曖昧になる(ガントチャート上でも境界に表示されて分かりづらい)。
      // 作業時間の中央に置くことで、その作業の区間内であることを明確にする
      const loggedAt =
        task.startedAt && task.endedAt
          ? Math.round((task.startedAt + task.endedAt) / 2)
          : (task.endedAt ?? task.startedAt ?? Date.now());
      await db.conditionLogs.add({
        id: uid(),
        date: task.date,
        time: formatClock(loggedAt),
        loggedAt,
        level,
        category: task.category,
        name: task.name,
      });
    }
    setConditionEditTaskId(null);
  }

  async function clearTaskCondition(task: DailyTask) {
    const existing = taskOwnConditionLog(task);
    if (existing) await db.conditionLogs.delete(existing.id);
    setConditionEditTaskId(null);
  }

  async function addFavoriteAndStart(masterTaskId: string) {
    const master = await db.masterTasks.get(masterTaskId);
    if (!master) return;
    const estimatedSeconds = await computeRemainingEstimatedSeconds(date, master.category, master.name, master.estimatedSeconds);
    requestStartNew(master.category, master.name, estimatedSeconds, master.id);
  }

  // 本日すでに完了した作業を、もう一度(新しいインスタンスとして)開始し直す
  async function restartCompletedTask(daily: DailyTask) {
    const estimatedSeconds = await computeRemainingEstimatedSeconds(date, daily.category, daily.name, daily.estimatedSeconds);
    // 案件・段階・ToDoから追加した作業は、その紐付けも引き継ぐ(実績の案件集計・ToDoの進捗に反映されるように)
    requestStartNew(daily.category, daily.name, estimatedSeconds, daily.masterTaskId, dailyTaskLinksOf(daily));
  }

  // 完了済みの作業を、同じインスタンスのまま「続きから」再開する(区間を追加して計測を継続する)。
  // 未計測(仮計測)が計測中の場合は二重計測になるため、先に判断を仰いでから合算/破棄する
  async function continueCompletedTaskDirect(daily: DailyTask, startAt: number, carried: TimeSegment[] = []) {
    // 仮計測から引き継ぐ閉じた区間は、反映済みの区間の後ろに足す(次の完了で今回分として数える)
    const segments = [...daily.segments, ...carried, { start: startAt }];
    await db.dailyTasks.update(daily.id, {
      segments,
      accumulatedMs: daily.accumulatedMs + closedSegmentsMs(carried),
      status: "running",
      endedAt: undefined,
      stoppedAt: undefined,
      // 反映済みの印が無い(この仕組みより前に完了した)作業は、完了時点の合計と区間を
      // 反映済みとみなす。これが無いと次の完了で前回分が実績に二重に足されてしまう
      recordedMs: daily.recordedMs ?? daily.accumulatedMs,
      recordedSegmentCount: daily.recordedSegmentCount ?? daily.segments.length,
    });
    setTaskViewTab("running");
  }

  function continueCompletedTask(daily: DailyTask) {
    if (provisionalActive) {
      setRestartChoice(null);
      setPendingContinue(daily);
      return;
    }
    continueCompletedTaskDirect(daily, Date.now());
  }

  // 未計測(仮計測)分を、これから続ける作業に合算する（未計測の開始時刻からそのまま続けて計測）
  async function resolvePendingContinueMerge() {
    if (!pendingContinue || !provisionalTask) return;
    const provisionalId = provisionalTask.id;
    const { closed, openStart } = provisionalCarry(provisionalTask.segments);
    await db.transaction("rw", db.dailyTasks, async () => {
      await continueCompletedTaskDirect(pendingContinue, openStart ?? Date.now(), closed);
      await db.dailyTasks.delete(provisionalId);
    });
    setPendingContinue(null);
  }

  // 未計測(仮計測)分は記録せずに打ち切り、続ける作業は今の時刻から新たに計測する
  async function resolvePendingContinueDiscard() {
    if (!pendingContinue || !provisionalTask) return;
    const provisionalId = provisionalTask.id;
    await db.transaction("rw", db.dailyTasks, async () => {
      await continueCompletedTaskDirect(pendingContinue, Date.now());
      await db.dailyTasks.delete(provisionalId);
    });
    setPendingContinue(null);
  }

  async function startSuggested() {
    if (!suggestedTask) return;
    const master = await findOrCreateMasterTask(suggestedTask.category, suggestedTask.name, 0);
    const estimatedSeconds = await computeRemainingEstimatedSeconds(
      date,
      suggestedTask.category,
      suggestedTask.name,
      master.estimatedSeconds
    );
    requestStartNew(suggestedTask.category, suggestedTask.name, estimatedSeconds, master.id);
  }

  // 作業名・対応部署を入力せずにすぐ計測を開始し、詳細は後から編集する。
  // どんな状態でもトラブル対応を最優先で開始する。仮計測を含め、計測中の作業が
  // （複数同時に計測中であっても全て）あればまず一時停止し、トラブル対応が
  // 終わったら自動的に再開できるよう覚えておく
  async function startTrouble() {
    setPastDate(null);
    const runningTasks = (tasks ?? []).filter((t) => t.status === "running");
    const count = (await db.dailyTasks.where("date").equals(date).toArray()).length;
    const nowMs = Date.now();
    const task: DailyTask = {
      id: uid(),
      date,
      order: count,
      category: "トラブル対応",
      name: `トラブル ${formatClock(nowMs)}`,
      estimatedSeconds: 0,
      status: "running",
      segments: [{ start: nowMs }],
      accumulatedMs: 0,
      startedAt: nowMs,
      isSpontaneous: true,
      isTrouble: true,
      resumeTaskIds: runningTasks.map((t) => t.id),
    };
    await db.transaction("rw", db.dailyTasks, async () => {
      for (const r of runningTasks) await pauseTask(r);
      await db.dailyTasks.add(task);
    });
    setTaskViewTab("running");
    // 押した後に何が起きて、どうすれば元に戻れるのかを一言で伝える
    const back = runningTasks.filter((t) => !t.isProvisional);
    showUndoToast(
      back.length > 0
        ? `⚡ トラブル対応を計り始めました。終わったら「終了」で「${workLabel(back[0])}」に戻ります`
        : "⚡ トラブル対応を計り始めました。終わったら「終了」を押してください"
    );
  }

  // 予定インポートで登録した作業(scheduledTime)がその時刻になったら、計測中の作業を
  // 計測中の作業が無ければそのまま差し込み開始する。トラブル対応と異なり、予定終了後に
  // 元の作業を自動再開はしない（予定の内容によって次にやることが変わり得るため、判断は
  // ユーザーに委ねる）。既に計測中の作業がある場合は、強制的に止めて差し込むのではなく、
  // 停止して開始するかどうかを確認する
  async function autoStartScheduledTask(task: DailyTask) {
    // 画面の状態(tasks)は直前に始めた作業がまだ反映されていないことがあり、それだと計測中の作業を
    // 見落として二重に計測を始めてしまうので、DBから読み直して判断する。確認と書き込みは1つの
    // トランザクションで行う(別のタブが同時に同じ予定を始めたり、別の作業を始めたりしても重ならないように)
    const outcome = await db.transaction("rw", db.dailyTasks, async () => {
      const latest = await db.dailyTasks.get(task.id);
      // 別のタブが先に扱った(自動開始の印が付いた・始めた・消した)なら何もしない
      if (!latest || latest.autoStartNotified || latest.status === "running" || latest.status === "done") return null;
      const runningTasks = (await db.dailyTasks.where("date").equals(task.date).toArray()).filter(
        (t) => t.status === "running" && t.id !== task.id
      );
      if (runningTasks.length > 0) {
        await db.dailyTasks.update(task.id, { autoStartNotified: true });
        return { runningTasks };
      }
      await startOrResumeScheduled(task.id, Date.now(), { autoStartNotified: true });
      return { runningTasks: [] as DailyTask[] };
    });
    if (!outcome) return;
    notify("予定の時刻になりました", `${task.category} / ${workLabel(task)}`, `schedule-${task.id}`);
    if (outcome.runningTasks.length > 0) setScheduleConflict({ task, runningTasks: outcome.runningTasks });
  }

  // 予定・時間割の時刻での開始。未着手なら新しく始め、一時停止中(時間割の続きの枠)なら
  // これまでの区間を残したまま続きから計測する。画面の状態は古いことがあるのでDBから読み直す
  async function startOrResumeScheduled(taskId: string, nowMs: number, extra: Partial<DailyTask> = {}) {
    const latest = await db.dailyTasks.get(taskId);
    if (!latest || latest.status === "running" || latest.status === "done") {
      if (latest && Object.keys(extra).length) await db.dailyTasks.update(taskId, extra);
      return;
    }
    if (latest.status === "paused") {
      await db.dailyTasks.update(taskId, { status: "running", segments: [...latest.segments, { start: nowMs }], ...extra });
    } else {
      await db.dailyTasks.update(taskId, { status: "running", segments: [{ start: nowMs }], startedAt: nowMs, ...extra });
    }
  }

  // 予定インポートの自動開始と、計測中の作業がバッティングした際の確認モーダルへの回答を反映する
  async function resolveScheduleConflict(startScheduled: boolean) {
    if (!scheduleConflict) return;
    const { task, runningTasks } = scheduleConflict;
    setScheduleConflict(null);
    if (!startScheduled) return;
    const nowMs = Date.now();
    await db.transaction("rw", db.dailyTasks, async () => {
      for (const r of runningTasks) await pauseTask(r);
      await startOrResumeScheduled(task.id, nowMs);
    });
  }

  function downloadScheduleTemplate() {
    downloadTextFile("schedule_template.csv", scheduleCsvTemplate());
  }

  // 予定CSVと、カレンダー(.ics)の両方を受ける。.icsはOutlook/Googleカレンダー/スマホの
  // カレンダーがそのまま書き出せる形式で、解析はブラウザ内で完結する。
  // どちらも同じ ScheduleRow に落としてから取り込むので、以降の扱いは共通
  async function importScheduleFile(file: File) {
    const text = await readTextFile(file);
    const isIcs = /\.ics$/i.test(file.name) || /BEGIN:VCALENDAR/i.test(text.slice(0, 200));

    let rows;
    let errors: string[];
    let notes: string[] = [];
    if (isIcs) {
      const parsed = parseIcsToScheduleRows(text);
      rows = parsed.rows;
      errors = parsed.errors;
      if (parsed.skipped > 0) notes.push(`終日・中止の予定${parsed.skipped}件は取り込みませんでした`);
      if (parsed.timezones.length > 0) {
        notes.push(`書き出し元のタイムゾーン: ${parsed.timezones.join("、")}（時刻は書かれたまま取り込みます）`);
      }
    } else {
      const parsed = parseScheduleCsv(text);
      rows = parsed.rows;
      errors = parsed.errors;
    }

    setScheduleImportErrors(errors);
    if (rows.length === 0) {
      // 以前は alert で知らせていた。画面を止めないよう、取り込み結果の行と通知で知らせる
      const empty =
        errors.length === 0
          ? isIcs
            ? `今日から${DEFAULT_IMPORT_DAYS}日以内に、取り込める予定が見つかりませんでした。`
            : "取り込める予定がありませんでした（このCSVにはヘッダーのみで、予定のデータ行がありません）。"
          : "";
      setScheduleImportResult([empty, ...notes].filter(Boolean).join(" / "));
      if (empty) showUndoToast(empty);
      return;
    }
    const { created } = await importScheduleRows(rows);
    setScheduleImportResult([`${created}件の予定を取り込みました。`, ...notes].join(" / "));
  }

  async function enableNotifications() {
    const perm = await requestNotificationPermission();
    setNotifPermission(perm);
  }

  const streakDays = useMemo(() => computeStreakDays(projectRecords ?? [], date), [projectRecords, date]);

  const methodSuggestions = useMemo(() => collectMethodSuggestions(projectRecords ?? []), [projectRecords]);
  // 作業ごとの「いつもの所要時間の幅」(直近90日に終えた回から)
  // (その日に1回読めば足りる。常に見張ると、開始・終了のたびに90日分を読み直して操作が重くなる)
  const [recentDone, setRecentDone] = useState<DailyTask[]>([]);
  useEffect(() => {
    let alive = true;
    void db.dailyTasks
      .where("date")
      .aboveOrEqual(shiftDateStr(date, -90))
      .filter((t) => t.status === "done")
      .toArray()
      .then((rows) => {
        if (alive) setRecentDone(rows);
      });
    return () => {
      alive = false;
    };
  }, [date]);
  const durationRangeByMaster = useMemo(() => durationRanges(recentDone), [recentDone]);

  // 同曜日比較: 本日の実績合計を、過去の同じ曜日の平均と比べる
  const todayTotalSeconds = useMemo(
    () => (projectRecords ?? []).filter((r) => r.date === date && !r.excludedFromStats).reduce((s, r) => s + r.seconds, 0),
    [projectRecords, date]
  );
  const sameWeekdayAvg = useMemo(() => {
    const averages = computeWeekdayAverages((projectRecords ?? []).filter((r) => r.date !== date));
    const dow = new Date(date + "T12:00:00").getDay();
    return averages.find((w) => w.dow === dow) ?? null;
  }, [projectRecords, date]);
  const latestConditionLevel =
    conditionLogs && conditionLogs.length > 0 ? conditionLogs[conditionLogs.length - 1].level : null;

  const [showTomorrowDraft, setShowTomorrowDraft] = useState(false);
  const [showDayPlan, setShowDayPlan] = useState(false);
  const [showTimebox, setShowTimebox] = useState(false);
  // 計測中のカードが画面に見えている間は、画面下の「計測中の帯」を出さない(同じ内容が二重になり、
  // 下に貼り付いた部分が大きくなってカードのボタンに重なっていた)。スクロールして見えなくなったら出す
  const [runningCardOnScreen, setRunningCardOnScreen] = useState(false);
  // 画面下に計測中の帯を出しているか(上の超過の流れる帯と重ねないため)
  const runningStripShown = !!runningStrip && !runningCardOnScreen;
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target);
          else visible.delete(e.target);
        }
        setRunningCardOnScreen(visible.size > 0);
      },
      // 画面下の貼り付き部分に隠れている範囲は「見えている」に数えない
      { rootMargin: "0px 0px -160px 0px" }
    );
    const observeAll = () => {
      io.disconnect();
      visible.clear();
      document.querySelectorAll("[data-running-card='true']").forEach((el) => io.observe(el));
      if (document.querySelectorAll("[data-running-card='true']").length === 0) setRunningCardOnScreen(false);
    };
    observeAll();
    // DOMの変化のたびに貼り直すと重いので、1フレームにまとめる
    let raf = 0;
    const mo = new MutationObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(observeAll);
    });
    mo.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-running-card"], childList: true });
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      mo.disconnect();
    };
  }, []);
  const [showReflection, setShowReflection] = useState(false);
  // 使っていない表示をそっと畳む(lib/panelUsage.ts)。どのパネルを触ったかは、パネルに付けた
  // data-panel-id を、画面のどこかを押した時に見て覚える
  const PANEL_LABELS: Record<string, string> = {
    favorites: "お気に入り",
    doneRestart: "完了した作業から再開",
    nextMove: "今この一手",
    suggested: "そろそろこの作業では?",
    condition: "体調",
    status: "本日の作業状況",
    challenge: "デイリーチャレンジ",
    autoAllocate: "自動配分",
    dayRing: "今日のリング",
    hourglass: "終業までに収まる?",
  };
  const { isFolded: isPanelFolded, touch: touchPanel } = usePanelUsage(Object.keys(PANEL_LABELS), now);
  // 作業の一覧と「そのほかの表示」のどれを出すかを決める設定が、読み終わったか。useSetting は読み終わるまで
  // 既定値を返すので、読み込み前に既定値(体調の記録はON 等)で出したパネルが直後に消え、下の中身が
  // 画面の中で上下に跳ねていた(CLS)。上の各 useSetting / usePanelUsage より後に呼ぶ(同じ順に読み出すので、
  // これが読み終わった時には上の値も届いている。automationSettingsLoaded と同じ考え方)
  const layoutSettingsLoaded = useSettingsLoaded([
    "today.taskViewTab",
    "today.collapseExtras",
    "today.collapseFavorites",
    "today.showStatusPanel",
    "today.showAutoAllocate",
    "today.notifyAskDismissed",
    "today.showSuggestedTask",
    "today.showNextMovePick",
    "today.showDailyChallenge",
    "today.showTaskClock",
    "condition.enabled",
    "ui.panelUsage",
    "ui.autoFoldPanels",
  ]);
  const foldedPanels = Object.entries(PANEL_LABELS)
    .filter(([id]) => isPanelFolded(id))
    .map(([id, label]) => ({ id, label }));
  useEffect(() => {
    if (background) return;
    const onDown = (e: PointerEvent) => {
      const id = (e.target as HTMLElement | null)?.closest?.("[data-panel-id]")?.getAttribute("data-panel-id");
      if (id) touchPanel(id);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [background, touchPanel]);
  const reflectionAnsweredToday = useLiveQuery(
    async () => !!(await db.settings.get(`reflection.daily.${date}`)),
    [date]
  );

  // 条件付き見積もり警告: 現在の体調・天気から、既存の分析データ(体調別/天気別の生産性)を使い
  // 「今日はいつもよりどのくらいかかりそうか」を一言添える(通知ではなく控えめなインライン表示)。
  // 上のconditionLogsは本日分だけに絞られているため、履歴分析用に全期間を別途取得する
  const allConditionLogsForEstimate = useLiveQuery(() => db.conditionLogs.toArray(), []);
  const weatherForecastsForEstimate = useLiveQuery(() => db.weatherForecasts.toArray(), []);
  const conditionProductivity = useMemo(
    () =>
      allMasterTasks && projectRecords && allConditionLogsForEstimate
        ? computeProductivityByCondition(allConditionLogsForEstimate, projectRecords, allMasterTasks)
        : [],
    [allMasterTasks, projectRecords, allConditionLogsForEstimate]
  );
  const weatherProductivityForEstimate = useMemo(
    () =>
      allMasterTasks && projectRecords && weatherForecastsForEstimate
        ? computeProductivityByWeather(weatherForecastsForEstimate, projectRecords, allMasterTasks)
        : [],
    [allMasterTasks, projectRecords, weatherForecastsForEstimate]
  );
  const estimateAdjustment = useMemo(() => {
    const MIN_SAMPLES = 3;
    const factors: string[] = [];
    let totalShortfallPct = 0;
    let count = 0;
    if (latestConditionLevel) {
      const row = conditionProductivity.find((r) => r.level === latestConditionLevel);
      if (row && row.sampleCount >= MIN_SAMPLES && row.avgProductivityPct < 95) {
        totalShortfallPct += 100 - row.avgProductivityPct;
        count++;
        factors.push("体調");
      }
    }
    const isRainyNow = (weather.current ?? []).some((c) => c.precipProbability >= 50);
    if (isRainyNow) {
      const row = weatherProductivityForEstimate.find((r) => r.bucket === "rain");
      if (row && row.sampleCount >= MIN_SAMPLES && row.avgProductivityPct < 95) {
        totalShortfallPct += 100 - row.avgProductivityPct;
        count++;
        factors.push("天気");
      }
    }
    if (count === 0) return null;
    return { factors, avgShortfallPct: Math.round(totalShortfallPct / count) };
  }, [latestConditionLevel, conditionProductivity, weather.current, weatherProductivityForEstimate]);

  // 個々のタスクカードの描画をmapのコールバックから関数として切り出したもの
  // 作業カード(TaskCard)に渡す、タブ全体で共有している状態と操作
  const taskCardCtx: TaskCardContext = {
    methodSuggestions,
    durationRangeByMaster,
    showTaskClock,
    conditionLogs,
    now,
    themedMode,
    va11hallaMode,
    wordingThemedMode,
    emphasizeRunning,
    conditionEnabled,
    standardWorkEnd,
    nextTaskId,
    provisionalActive,
    effectiveLastStopTime,
    runningTaskIds,
    runningTaskKeys,
    favoriteMasterIds,
    predictedSecondsByTaskId,
    projectedFinishByTaskId,
    topRankedKeys,
    effectiveAllocation,
    projectMap,
    projectTotalSeconds,
    todoTaskMap,
    draggingTaskId,
    setDraggingTaskId,
    conditionEditTaskId,
    setConditionEditTaskId,
    taskOwnConditionLog,
    taskDisplayConditionLevel,
    // 作業カードからの開始は利用者が自分で始めたものなので、ほかの計測中の作業より優先する
    startTask: (task: DailyTask, startAt?: number) => startTask(task, startAt, true),
    pauseTask,
    finishTask,
    deleteTask,
    reorderPendingTask,
    toggleTaskFavorite,
    toggleAutoStart,
    toggleLinkedProjectComplete,
    completeLinkedTodo,
    setTaskCondition,
    clearTaskCondition,
    onRequestStageConfirm: (task) => setConfirmQueue((q) => [...q, { kind: "stage", task }]),
    setEditingTask,
    setDeletingCompletedTask,
    setAddTimeTask,
    setManualFinishTaskTarget,
    setFinishAtTask,
    setSecondaryProjectsTask,
    onOpenTodoDetail,
    onOpenProjectEdit,
    onSplitTask: setSplittingTask,
    onMergeTask: setMergingTask,
    movePendingTask,
    pendingOrderIds,
  };
  // 灯りの書記の一頁に渡すもの。計測の開始・停止は作業カードと同じ処理をそのまま使う
  const akariHandlers = {
    startTask: (task: DailyTask) => startTask(task, undefined, true),
    pauseTask,
    finishTask: (task: DailyTask) => finishTask(task),
    finishAt: setFinishAtTask,
    addTask: () => {
      setPastDate(null);
      setShowAddDialog(true);
    },
    openPendingTab: () => setTaskViewTab("pending"),
    workLabel,
    // 止め忘れの下書きを確定した後: 通常の「終了」と同じ後処理(確定前の作業の控えから)
    afterForgotStop: (taskId: string) => {
      const t = (tasks ?? []).find((x) => x.id === taskId);
      if (t) void afterFinish(t);
    },
  };
  const akariDraftInput = {
    records: projectRecords ?? EMPTY_RECORDS,
    todos: linkedTodoTasks ?? EMPTY_TODOS,
    masters: allMasterTasks ?? EMPTY_MASTERS,
    lastActivityAt: lastActivityAt(lastActivityRef.current),
    projectTitleById: projectTitleById,
    workStart: standardWorkStart,
    workEnd: standardWorkEnd,
    breaks: breakRanges,
  };
  // 過去の日のカード: 計測・予測・体調(今日の体調ログ)は今日だけのものなので外す
  const pastCardCtx: TaskCardContext = {
    ...taskCardCtx,
    conditionEnabled: false,
    nextTaskId: null,
    provisionalActive: false,
    runningTaskIds: EMPTY_IDS,
    runningTaskKeys: EMPTY_IDS,
    predictedSecondsByTaskId: EMPTY_SECONDS,
    projectedFinishByTaskId: EMPTY_SECONDS,
    effectiveAllocation: null,
  };

  return (
    <div className="space-y-4">
      {/* 実行中タブでは、すぐ下の計測中のカードが同じことを(赤い帯・超過の時間で)出しているので重ねて出さない。
          ほかのタブを見ている時だけ、超過に気づけるよう流す */}
      {/* 画面下の計測中の帯が出ている時も、帯が超過を(赤く)出しているので重ねない */}
      {themedMode && runningOverrunTasks.length > 0 && taskViewTab !== "running" && !runningStripShown && (
        <div
          className={`warning-ticker panel px-3 py-2 text-xs font-bold ${
            va11hallaMode ? "border border-v11-pink/60 bg-v11-pink/10 text-v11-pink" : `border border-alert/60 bg-alert/10 ${emphasisTextClass(themedMode)}`
          }`}
        >
          <div className="warning-ticker-track">
            {(() => {
              const names = runningOverrunTasks.map((t) => `${t.category}/${workLabel(t)}`).join("、");
              // 文言表示がオフの時はタイマーの階級名(ALEPH等)も出さず、通常の言い回しにする
              const tierName = wordingThemedMode ? worstRiskTier?.name : undefined;
              const message =
                wordingThemedMode === "va11halla"
                  ? `⚡ GLITCH CITY NETWORK ⚡ 予測時間を超過して稼働中の注文が${runningOverrunTasks.length}件${
                      tierName ? `（最大: ${tierName}）` : ""
                    }： ${names}`
                  : wordingThemedMode === "persona5"
                    ? `★ 予告状 ★ 潜入予定時間を超過している作業が${runningOverrunTasks.length}件${
                        tierName ? `（最大階級: ${tierName}）` : ""
                      }： ${names}`
                    : wordingThemedMode === "natsuyasumi"
                      ? `☀ 夏休みの日記帳より ☀ 予定より長引いている作業が${runningOverrunTasks.length}件あります${
                          tierName ? `（今日のお天気: ${tierName}）` : ""
                        }： ${names}`
                      : wordingThemedMode === "lobotomy"
                          ? `⚠ 収容の不安定化を検知 ⚠ 予測を超過して計測中の作業が${runningOverrunTasks.length}件あります${
                              tierName ? `（最大警戒階級: ${tierName}）` : ""
                            }： ${names}`
                          : `⚠ 予測を超過して計測中の作業が${runningOverrunTasks.length}件あります： ${names}`;
              // 切れ目なく流すため2回続けて並べる(動きを減らす設定では2つ目を隠す)
              return (
                <>
                  <span>{message}</span>
                  <span className="warning-ticker-dup" aria-hidden="true">
                    　{message}
                  </span>
                </>
              );
            })()}
          </div>
        </div>
      )}
      {quickActionMessage && (
        <div className="panel flex items-center justify-between gap-2 border border-cream/30 p-4">
          <p className="text-sm font-bold text-cream">{quickActionMessage}</p>
          <button className="text-xs text-cream/50" onClick={() => setQuickActionMessage(null)}>
            閉じる
          </button>
        </div>
      )}
      {weather.alert && (
        <div className="panel flex items-center justify-between gap-2 border border-alert/40 p-4">
          <p className="text-sm font-bold text-cream">
            ☔ {weather.alert.placeLabel}で{formatCrossingDateTime(weather.alert.atIso)}頃、降水確率
            {weather.alert.precipProbability}%の見込みです（{Math.round(weather.alert.hoursUntil * 10) / 10}時間後）
          </p>
          <button className="text-xs text-cream/50" onClick={weather.dismissAlert}>
            閉じる
          </button>
        </div>
      )}
      <TodayToolbar
        date={date}
        simpleButtons={simpleButtons}
        themedMode={themedMode}
        streakDays={streakDays}
        growthStageEnabled={growthStageEnabled}
        todayTotalSeconds={todayTotalSeconds}
        sameWeekdayAvg={sameWeekdayAvg}
        reflectionAnsweredToday={!!reflectionAnsweredToday}
        hasTasks={!!tasks && tasks.length > 0}
        voice={{
          available: voiceEnabled && !voiceUnsupported,
          listening: voiceListening,
          handsFree: handsFreeMode,
          onToggle: voiceListening ? stopVoiceListening : startVoiceListening,
        }}
        showScheduleCsvTools={showScheduleCsvTools}
        onTrouble={() => startTrouble()}
        onAddTask={() => {
          setPastDate(null);
          setShowAddDialog(true);
        }}
        onDayPlan={() => setShowDayPlan(true)}
        onTomorrowDraft={() => setShowTomorrowDraft(true)}
        onTimebox={() => setShowTimebox(true)}
        onReflection={() => setShowReflection(true)}
        onDownloadScheduleTemplate={downloadScheduleTemplate}
        onImportScheduleFile={importScheduleFile}
        onRegenerate={requestGenerateFromTemplate}
        viewDate={viewDate}
        onShiftDay={(delta) => {
          const next = shiftDateStr(viewDate, delta);
          setPastDate(next < date ? next : null);
        }}
        onToday={() => setPastDate(null)}
      />

      {isPastView ? (
        <div className="space-y-3" data-testid="past-day-view">
          <div className="panel flex flex-wrap items-center gap-x-2 gap-y-1 border border-cream/30 px-4 py-2.5 text-sm" role="status">
            <span className="font-bold text-cream">{shortDateLabel(viewDate)}を表示中</span>
            <span className="text-cream/40" aria-hidden="true">
              —
            </span>
            <button className="font-bold text-accent underline underline-offset-2" onClick={() => setPastDate(null)}>
              今日へ戻る
            </button>
            <p className="caption w-full">時刻・手段・名前の直し、削除、分ける・まとめるができます。開始や計測は今日だけです。</p>
          </div>
          {pastTasks === undefined ? (
            <div className="min-h-[40vh]" aria-busy="true" />
          ) : pastDoneTasks.length === 0 ? (
            <div className="empty-state">
              <EmptyArt name="done" />
              <p>この日の完了した作業はありません</p>
            </div>
          ) : (
            <>
              {pastDoneTasks.map((task) => (
                <TaskCard key={task.id} task={task} ctx={pastCardCtx} />
              ))}
              <div className={pastDoneTasks.length > 20 ? "max-h-[60vh] overflow-y-auto" : ""}>
                <CompletedTasksGantt
                  tasks={pastDoneTasks}
                  date={viewDate}
                  onOpenEdit={(task) => setEditingTask(task)}
                  onCommitTimes={commitGanttTimes}
                />
              </div>
            </>
          )}
          {(pastTasks ?? []).some((t) => t.status !== "done" && !t.isProvisional) && (
            <p className="caption px-1">
              この日にはほかに、完了していない作業が{(pastTasks ?? []).filter((t) => t.status !== "done" && !t.isProvisional).length}件あります。
            </p>
          )}
        </div>
      ) : (
      <>
      <TimeboxBand boxes={timeboxes} now={now} workLabel={workLabel} onEdit={() => setShowTimebox(true)} />

      {/* ペルソナ風: 日めくりと、期日の迫る仕事の予告状 */}
      {themedMode === "persona5" && <CallingCardPanel today={date} />}

      {scheduleImportResult && <p className="text-xs text-cream/70">{scheduleImportResult}</p>}
      {scheduleImportErrors.length > 0 && (
        <div className="panel border border-alert/40 p-3 text-xs text-alert">
          {scheduleImportErrors.map((e, i) => (
            <div key={i}>{e}</div>
          ))}
        </div>
      )}

      {/* 1280px以上の広い画面では、左に作業(次の予定・カード・打刻)、右に「そのほかの表示」を
          22remの細い列で並べる。1列だと横に間延びして、カードと輪・砂時計が数画面離れていたため。
          右列は画面より背が高いので sticky にはしない。DOMの順序(カード → そのほかの表示)は変えない。
          画面下の BottomTabBar はこの格子の外に置く(格子の中だと sticky がセルの中で止まるため) */}
      {/* 今日の作業と、何を出すかの設定(layoutSettingsLoaded)を読み込むまでは、作業の一覧も下の
          「そのほかの表示」も出さず、画面の高さだけ取っておく。
         以前は読み込み前に「作業はありません」を出し、読み込み後にその上へテンプレートの枠が差し込まれて、
         下のパネルがまとめて130pxほど押し下げられていた(モバイルの CLS 0.4 の大半)。高さを取っておくのは、
         下の BottomTabBar(sticky)が一旦上に来てから画面下へ跳ねないようにするため */}
      {tasks === undefined || !layoutSettingsLoaded ? (
        <div className="min-h-screen" aria-busy="true" />
      ) : (
      <AkariLayoutSwitch
        // 一頁は今日だけ(過去の日を見ている時は、この外の過去の日の表示になる)
        active={akariLayout && taskViewTab === "running" && !background && !isPastView}
        renderPage={({ openFold }) => (
          <AkariOnePage
            now={now}
            today={date}
            tasks={tasks ?? []}
            draftInput={akariDraftInput}
            predictedSecondsByTaskId={predictedSecondsByTaskId}
            projectedFinishByTaskId={projectedFinishByTaskId}
            handlers={akariHandlers}
            onOpenProvisional={() => openFold(AKARI_PROVISIONAL_ANCHOR)}
          />
        )}
      >
      <div className={`space-y-4 ${taskViewTab !== "board" ? "xl:grid xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start xl:gap-x-6 xl:space-y-0" : ""}`}>
      <div className="min-w-0 space-y-4">
      {taskViewTab === "board" && <UnifiedBoardSection onOpenTodo={onOpenTodoTab} />}

      {taskViewTab !== "board" && (
        <div key={taskViewTab}>
      {/* 今日の作業がまだ1件もない時は、曜日のテンプレートから作る枠を作業リストの一番上に出す。
          以前は「そのほかの表示」の中(家事・お気に入りの下)にあって、探さないと見つからなかった */}
      {tasks && tasks.every((t) => t.isProvisional) && (taskViewTab === "running" || taskViewTab === "pending") && (
        <div className="panel mb-3 flex flex-wrap items-center gap-3 p-4" data-testid="template-generate">
          <h2 className="w-full font-display text-base font-bold">
            <IconLabel text="📋 今日の作業をテンプレートから作る" />
          </h2>
          <select
            value={weekday ?? ""}
            onChange={(e) => setWeekday(e.target.value ? (Number(e.target.value) as Weekday) : null)}
            className="rounded-lg border border-cream/20 bg-ink px-3 py-2 text-cream"
            aria-label="使うテンプレートの曜日"
          >
            {([1, 2, 3, 4, 5] as Weekday[]).map((w) => (
              <option key={w} value={w}>
                {WEEKDAY_LABELS[w]}曜日
              </option>
            ))}
          </select>
          <button className="btn-pill" onClick={requestGenerateFromTemplate}>
            テンプレートから生成
          </button>
          {jsWeekdayToApp(new Date()) === null && (
            <p className="caption w-full">今日は土日なので、選んだ曜日（はじめは月曜日）のテンプレートを使います。</p>
          )}
        </div>
      )}
      {provisionalTask && taskViewTab === "running" && (() => {
        const card = (
          <ProvisionalTaskCard
            task={provisionalTask}
            now={now}
            candidateTasks={candidateTasks}
            completedTasks={completedTasksForProvisional}
            favorites={favorites ?? []}
            onAssignExisting={resolveProvisionalToExisting}
            onAssignNew={resolveProvisionalAsNew}
            onFinishAsIs={resolveProvisionalFinish}
            onRecordAs={resolveProvisionalRecordAs}
            onSplit={resolveProvisionalSplit}
          />
        );
        // 灯りの書記の下書きの「分ける」から、このカードへ寄せるための目印(今の森では包まない)
        return akariLayout ? (
          <div id={AKARI_PROVISIONAL_ANCHOR} className="scroll-mt-4">
            {card}
          </div>
        ) : (
          card
        );
      })()}

      {/* 期限切れ・本日期限がどちらも0件なら、枠は出さず1行だけにする */}
      {taskViewTab === "pending" &&
        pendingDueSummary.todoOverdue + pendingDueSummary.todoDueToday + pendingDueSummary.projectOverdue + pendingDueSummary.projectDueToday === 0 && (
          <p className="caption mb-2 px-1 text-cream/40">ToDo・案件とも、期限切れ・本日期限はありません</p>
        )}
      {taskViewTab === "pending" &&
        pendingDueSummary.todoOverdue + pendingDueSummary.todoDueToday + pendingDueSummary.projectOverdue + pendingDueSummary.projectDueToday > 0 && (
        <div className="panel flex flex-wrap gap-x-6 gap-y-2 px-4 py-3 text-xs">
          {(() => {
            const hasTodo = pendingDueSummary.todoOverdue > 0 || pendingDueSummary.todoDueToday > 0;
            const Wrapper = hasTodo ? "button" : "div";
            return (
              <Wrapper
                className={`flex items-center gap-1.5 ${hasTodo ? "rounded-lg hover:bg-cream/5" : ""}`}
                {...(hasTodo ? { onClick: () => setDueDetailKind("todo") } : {})}
              >
                <span className="text-cream/50">✅ ToDo</span>
                {pendingDueSummary.todoOverdue > 0 && (
                  <span className="chip" data-tone="alert" data-size="lg">
                    期限切れ {pendingDueSummary.todoOverdue}件
                  </span>
                )}
                {pendingDueSummary.todoDueToday > 0 && (
                  <span className="chip" data-tone="caution" data-size="lg">
                    本日期限 {pendingDueSummary.todoDueToday}件
                  </span>
                )}
                {!hasTodo && <span className="text-cream/40">期限切れ・本日期限なし</span>}
              </Wrapper>
            );
          })()}
          {(() => {
            const hasProject = pendingDueSummary.projectOverdue > 0 || pendingDueSummary.projectDueToday > 0;
            const Wrapper = hasProject ? "button" : "div";
            return (
              <Wrapper
                className={`flex items-center gap-1.5 ${hasProject ? "rounded-lg hover:bg-cream/5" : ""}`}
                {...(hasProject ? { onClick: () => setDueDetailKind("project") } : {})}
              >
                <span className="text-cream/50">📁 案件</span>
                {pendingDueSummary.projectOverdue > 0 && (
                  <span className="chip" data-tone="alert" data-size="lg">
                    期限切れ {pendingDueSummary.projectOverdue}件
                  </span>
                )}
                {pendingDueSummary.projectDueToday > 0 && (
                  <span className="chip" data-tone="caution" data-size="lg">
                    本日期限 {pendingDueSummary.projectDueToday}件
                  </span>
                )}
                {!hasProject && <span className="text-cream/40">期限切れ・本日期限なし</span>}
              </Wrapper>
            );
          })()}
          {pendingDueSummary.todoOverdue > 0 && (
            <button
              className="btn-pill w-full text-xs sm:ml-auto sm:w-auto"
              onClick={() => setShowOverdueTodoPicker(true)}
              data-testid="add-overdue-todos"
            >
              <IconLabel text="📌 期限切れのToDoを予定に入れる" />
            </button>
          )}
        </div>
      )}

      {showOverdueTodoPicker && (
        <BulkAddToTodayDialog
          tasks={overdueTodoItems}
          defaultCategoryOf={overdueTodoCategory}
          alreadyAddedIds={todoIdsInToday}
          subtitleOf={overdueTodoSubtitle}
          onConfirm={(items) => void addOverdueTodosToToday(items)}
          onClose={() => setShowOverdueTodoPicker(false)}
        />
      )}

      {dueDetailKind && (
        <DueDetailDialog
          kind={dueDetailKind}
          date={date}
          todoItems={pendingDueTodoItems}
          todoTaskMap={todoTaskMap}
          projectItems={pendingDueProjectItems}
          onOpenTodo={(id) => {
            setDueDetailKind(null);
            onOpenTodoDetail(id);
          }}
          onOpenProject={(id) => {
            setDueDetailKind(null);
            onOpenProjectEdit(id);
          }}
          onClose={() => setDueDetailKind(null)}
        />
      )}

      {taskViewTab === "running" && !background && (
        <NextScheduleBar
          tasks={tasks ?? []}
          date={date}
          now={now}
          runningFinishMs={(() => {
            const r = (tasks ?? []).find((t) => t.status === "running" && !t.isProvisional);
            return r ? projectedFinishByTaskId.get(r.id) : undefined;
          })()}
        />
      )}
      <div className="space-y-3">
        {visibleTasks.length === 0 && (
          // 文言は <p> に残し(getByText で探せるように)、森モードだけ空き地(完了タブは土の中の種)の線画を添える
          <div className="empty-state">
            <EmptyArt name={taskViewTab === "done" ? "done" : "today"} />
            <p>
              {taskViewTab === "running" && "実行中・一時停止中の作業はありません"}
              {taskViewTab === "pending" && "予定している作業はありません"}
              {taskViewTab === "done" && "完了した作業はまだありません"}
            </p>
          </div>
        )}
        {/* 完了が多い日(数百件)に全部を描くと開くのも操作も重いので、新しい方から30件だけ出す。
            並びは終えた順のまま(下ほど新しい)で、古い分は上のボタンで開く */}
        {hiddenDoneCount > 0 && (
          <button className="btn-pill-outline w-full text-sm" onClick={() => setDoneShown((n) => n + 60)}>
            ▲ それより前の{hiddenDoneCount}件を表示
          </button>
        )}
        {(hiddenDoneCount > 0 ? visibleTasks.slice(hiddenDoneCount) : visibleTasks).map((task) => (
          <TaskCard key={task.id} task={task} ctx={taskCardCtx} />
        ))}
      </div>
      {/* 完了タブは、直すことの多いカードを先に出し、予定と実績・ガントはその下にする */}
      {taskViewTab === "done" && (
        <div className="mt-4 space-y-4">
      {taskViewTab === "done" && !background && <PlanActualPanel tasks={tasks ?? []} />}
      {taskViewTab === "done" && (
        // 1件1行なので、完了が多い日は縦に何画面分にもなり、下の作業の一覧にたどり着けなかった。高さを区切る
        <div className={nonProvisionalSortedTasks.length > 20 ? "max-h-[60vh] overflow-y-auto" : ""}>
        <CompletedTasksGantt
          tasks={nonProvisionalSortedTasks}
          date={date}
          onOpenEdit={(task) => setEditingTask(task)}
          onCommitTimes={commitGanttTimes}
        />
        </div>
      )}
        </div>
      )}
        </div>
      )}


      <QuickStampPanel date={date} now={now} />
      </div>

      {/* 作業の開始に使うもの(テンプレート・お気に入り・提案など)と、状況の表示(作業状況・
          チャレンジ・自動配分・通知など)は、作業リストの下にまとめる。以前は作業リストの上に
          並んでいて、スマホでは作業リストが数画面下に埋もれていた。まとめて折りたためる
          広い画面では1列だと横に間延びするため、中のパネルを2列に並べる(区切りと今日の記録は横いっぱい) */}
      <div className="space-y-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-4 lg:space-y-0 xl:grid-cols-1">
        {/* 箱ではなく区切り線にする。説明は折り返さず1行で切る(2行になると見出しの位置がずれていた) */}
        <button
          className="fold-head lg:col-span-2 xl:col-span-1"
          onClick={() => setExtrasCollapsedStr(extrasCollapsed ? "false" : "true")}
          aria-expanded={!extrasCollapsed}
        >
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="section-title shrink-0">
              <Icon emoji="🧰" /> そのほかの表示
            </span>
            <span className="min-w-0 truncate text-[11px] font-normal text-cream/50">お気に入り・提案・作業状況 など</span>
          </span>
          <span>{extrasCollapsed ? "▶ 開く" : "▼ たたむ"}</span>
        </button>
        {!extrasCollapsed && (
          <>
            {/* 作業をすぐ始めるもの(お気に入り・再開・提案)は、輪・砂時計より先に出す */}
            {!isPanelFolded("favorites") && favorites && favorites.length > 0 && (
              <div data-panel-id="favorites" className="panel p-4">
                <button
                  className="flex w-full items-center justify-between text-left"
                  onClick={() => setFavoritesCollapsedStr(favoritesCollapsed ? "false" : "true")}
                >
                  <h3 className="section-title font-display">
                    <Icon emoji="★" filled /> お気に入り（ワンタップで追加+開始）
                    {favoritesCollapsed && <span className="ml-1 font-normal text-cream/40">（{favorites.length}件）</span>}
                  </h3>
                  <span className="text-xs text-cream/40">{favoritesCollapsed ? "▶" : "▼"}</span>
                </button>
                {!favoritesCollapsed && (
                  <>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {favorites.map((f) => (
                        <div
                          key={f.id}
                          className="flex items-center gap-1 rounded-full border border-cream/20 bg-ink py-1 pl-1 pr-2"
                        >
                          <button
                            onClick={() => addFavoriteAndStart(f.id)}
                            className="rounded-full px-3 py-1 text-sm text-cream hover:bg-cream/10"
                          >
                            ★ {f.category} / {f.name}
                          </button>
                          {quickStartEnabled && (
                            <div className="flex gap-0.5">
                              {[1, 2, 3, 4].map((slot) => (
                                <button
                                  key={slot}
                                  onClick={() => toggleQuickSlot(f.id, slot)}
                                  title={`ホーム画面ショートカット${slot}に割り当て`}
                                  className={`h-5 w-5 rounded text-[10px] font-bold ${
                                    f.quickSlot === slot ? "bg-alert text-ink" : "text-cream/30 hover:text-cream/70"
                                  }`}
                                >
                                  {slot}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                    {quickStartEnabled && (
                      // 毎日目に入る場所に長い説明が出っぱなしだったので、知りたい時だけ開く形にする
                      <details className="mt-2 text-[10px] text-cream/40">
                        <summary className="cursor-pointer select-none text-[11px] text-cream/50">① 〜 ④ の番号ボタンについて</summary>
                        <p className="mt-1">
                        番号を押すと、ホーム画面に追加したこのアプリのアイコンを長押しして出てくる「クイック起動①〜④」ショートカットにその作業を割り当てられます。ショートカットをタップすると、計測中なら終了・一時停止中なら再開・それ以外なら新規開始、とワンタップで切り替わります(対応はAndroidのChrome/Edge等。iOS Safariのホーム画面追加ではショートカットメニュー自体が利用できません)。設定画面でOFFにできます。
                        </p>
                      </details>
                    )}
                  </>
                )}
              </div>
            )}

            {!isPanelFolded("doneRestart") && doneTodayUnique.length > 0 && (
              <div data-panel-id="doneRestart" className="panel p-4">
                <h3 className="section-title font-display">
                  <IconLabel text="✅ 完了した作業から再開" />
                </h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {doneTodayUnique.map((d) => (
                    <button
                      key={d.id}
                      onClick={() => setRestartChoice(d)}
                      className="rounded-full border border-cream/20 bg-ink px-3 py-1.5 text-sm text-cream hover:bg-cream/10"
                    >
                      ✅ {d.category} / {workLabel(d)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!isPanelFolded("nextMove") && showNextMovePick && nextTaskPick && (
              // 提案であって警告ではないため、珊瑚色(遅れ・超過の色)ではなく「今できること」の緑にする
              <div data-panel-id="nextMove" className="panel flex flex-wrap items-center justify-between gap-2 border border-accent/45 bg-accent/[0.06] p-4">
                <div>
                  <h3 className="section-title font-display text-accent">
                    <IconLabel text="🎯 今この一手" />
                  </h3>
                  <p className="section-sub">{nextTaskPick.reason}</p>
                  <p className="mt-1 text-sm text-cream">
                    {nextTaskPick.category} / {nextTaskPick.name}
                  </p>
                </div>
                <button className="btn-pill text-sm" onClick={startNextTaskPick}>
                  ワンタップで開始
                </button>
              </div>
            )}

            {!isPanelFolded("suggested") && showSuggestedTask && suggestedTask && (
              <div data-panel-id="suggested" className="panel flex flex-wrap items-center justify-between gap-2 p-4">
                <div>
                  <h3 className="section-title font-display">
                    <IconLabel text="💡 そろそろこの作業では?" />
                  </h3>
                  <p className="section-sub">
                    同じ曜日のこの時間帯によく行っている作業です（{suggestedTask.count}回）
                  </p>
                  <p className="mt-1 text-sm text-cream">
                    {suggestedTask.category} / {suggestedTask.name}
                  </p>
                </div>
                <button className="btn-pill text-sm" onClick={startSuggested}>
                  ワンタップで開始
                </button>
              </div>
            )}

            {!background && <WeeklySummaryCard today={date} />}
            {!background && !isPanelFolded("dayRing") && (
              <div data-panel-id="dayRing">
                <DayRing tasks={tasks ?? []} date={date} now={now} onEditTask={(t) => setEditingTask(t)} />
              </div>
            )}
            {!background && !isPanelFolded("hourglass") && (
              <div data-panel-id="hourglass">
                <HourglassPanel
                  tasks={tasks ?? []}
                  predictedSecondsByTaskId={predictedSecondsByTaskId}
                  elapsedMsOf={(t) => segmentsAccumulatedMs(t, now)}
                  now={now}
                  workEnd={standardWorkEnd}
                />
              </div>
            )}
            {themedMode === "home" && !background && <ChorePanel today={date} onStart={addFavoriteAndStart} />}
            {themedMode === "persona5" && <PersonaStatsPanel today={date} />}

            {!isPanelFolded("condition") && conditionEnabled && (
              <div data-panel-id="condition" className="panel p-4">
                <h3 className="section-title mb-2 font-display">今の体調</h3>
                <div className="flex flex-wrap gap-2">
                  {CONDITION_LEVELS.map((c) => (
                    <button
                      key={c.level}
                      className={
                        c.level === latestConditionLevel
                          ? "btn-pill p-1.5"
                          : "btn-pill-outline p-1.5"
                      }
                      onClick={() => logCondition(c.level)}
                      aria-label={c.label}
                      title={c.label}
                    >
                      <ConditionGlyph level={c.level} size={28} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <TodayHandoffPanel today={date} />
            {!isPanelFolded("status") && showStatusPanel && (
              <div data-panel-id="status">
                <TodayStatusPanel
                  tasks={tasks ?? []}
                  conditionLogs={conditionLogs ?? []}
                  now={now}
                  standardWorkStart={standardWorkStart}
                  standardWorkEnd={standardWorkEnd}
                />
              </div>
            )}
            {/* 裏で動いている間(独自の画面に差し替えるモード)は出さない。出すと、そのモードの画面にある
                チャレンジ欄と二重に達成を祝い、通知が2つ並んでいた */}
            {!isPanelFolded("challenge") && showDailyChallenge && !background && (
              <div data-panel-id="challenge">
                {/* 今日の作業はこちらで読み終わっているので渡す。パネルが自分で読み直す間(数フレーム)
                    高さ0で、読み終わってから348px現れ、下のパネルを押し下げていたため */}
                <DailyChallengePanel tasks={tasks} />
              </div>
            )}
            <TodayHintPanel />
            <BackupNudge />
            <TodayMemoPanel onOpenMemo={onOpenMemo} />
            {startedForceStopRanges.length > 0 && (
              <div className="panel space-y-2 p-4">
                <h3 className="section-title font-display">
                  <IconLabel text="☕ 本日の休憩" />
                </h3>
                <p className="section-sub">
                  この時間帯になると計測中の作業を自動で一時停止します。移動やミーティングなどで実際には
                  作業していた場合は、後からその作業に割り当てられます。
                </p>
                <div className="space-y-1.5">
                  {startedForceStopRanges.map((r, i) => (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink/50 px-3 py-2 text-sm">
                      <span className="text-cream/70">
                        {r.start}〜{r.end}
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {(r.checklist?.length ?? 0) > 0 && (
                          <button className="btn-pill-outline text-xs" onClick={() => setBreakChecklistRange(r)}>
                            チェックリストを見る
                          </button>
                        )}
                        <button className="btn-pill-outline text-xs" onClick={() => setBreakAssignRange(r)}>
                          実は作業していた分を割り当てる
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* オフ(初期値)の間は1行だけにし、押した時に切り替えの枠を開く */}
            {!isPanelFolded("autoAllocate") && showAutoAllocate && autoAllocateMode === "off" && !autoAllocateOpened && (
              <div data-panel-id="autoAllocate">
                <button className="caption text-left text-cream/50 hover:text-cream/80" onClick={() => setAutoAllocateOpened(true)}>
                  自動配分を使う…
                </button>
              </div>
            )}
            {!isPanelFolded("autoAllocate") && showAutoAllocate && (autoAllocateMode !== "off" || autoAllocateOpened) && (
              <div data-panel-id="autoAllocate">
                <AutoAllocatePanel
                  mode={autoAllocateMode as AutoAllocateMode}
                  onModeChange={setAutoAllocateMode}
                  standardWorkEnd={standardWorkEnd}
                  allocation={effectiveAllocation}
                  manualComputed={!!manualAllocation}
                  manualComputedAt={manualAllocationAt}
                  onRunManual={runManualAllocation}
                />
              </div>
            )}
            {foldedPanels.length > 0 && (
              <details className="panel p-3 text-xs text-cream/60" data-testid="folded-panels">
                <summary className="cursor-pointer select-none">
                  しばらく使っていない表示（{foldedPanels.length}）
                </summary>
                <p className="mt-1 text-[11px] text-cream/45">30日以上触っていないので畳んでいます。押すと元の場所に戻ります。</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {foldedPanels.map((p) => (
                    <button key={p.id} className="btn-pill-outline px-3 py-1 text-xs" onClick={() => touchPanel(p.id)}>
                      {p.label}を戻す
                    </button>
                  ))}
                </div>
              </details>
            )}
            {notifPermission !== "granted" && notifPermission !== "unsupported" && notifyAskDismissedStr !== "true" && (
              <div className="panel flex items-center justify-between gap-3 p-4">
                <p className="text-sm text-cream/80">予定超過を通知でお知らせできます。</p>
                {/* 狭い画面でボタンの文字が2行に折れていたため、ボタンは縮めず折り返さない */}
                <div className="flex shrink-0 items-center gap-2">
                  {/* 毎日出っぱなしにならないよう、断ったら出さない(設定から許可はできる) */}
                  <button className="whitespace-nowrap text-xs text-cream/50" onClick={() => setNotifyAskDismissedStr("true")}>
                    今はしない
                  </button>
                  <button className="btn-pill-outline whitespace-nowrap text-sm" onClick={enableNotifications}>
                    通知を許可
                  </button>
                </div>
              </div>
            )}

            {geoTrackingEnabled && (
              <GeoTrackingStatus
                error={geoMovement.error}
                distanceThresholdMeters={geoDistanceThresholdMeters}
                category={geoCategorySetting}
                taskName={geoTaskNameSetting}
                stillMs={geoStillMs}
              />
            )}

            {geoArrivalEnabled && (
              <GeoArrivalStatus
                error={geoArrival.error}
                placeCount={(geoPlaces ?? []).length}
                wakeLockActive={wakeLock.active}
                wakeLockError={wakeLock.error}
              />
            )}

            {weather.notifyEnabled && (weather.places ?? []).length > 0 && (
              <WeatherStatus
                placeCount={(weather.places ?? []).length}
                thresholdPercent={weather.thresholdStr}
                leadHours={weather.leadHoursStr}
                error={weather.error}
                checking={weather.checking}
                lastCheckedAt={weather.lastCheckedAt}
                current={weather.current}
                nextCrossings={weather.nextCrossings}
                onCheckNow={weather.checkNow}
              />
            )}

            {estimateAdjustment && (
              <div className="panel p-4">
                <p className="text-sm text-cream/80">
                  🔍 今日は{estimateAdjustment.factors.join("・")}の影響で、いつもより
                  <span className="mx-1 font-bold text-alert">+{estimateAdjustment.avgShortfallPct}%</span>
                  ほど時間がかかる見込みです。
                </p>
                <p className="mt-1 text-[10px] text-cream/40">
                  過去の{estimateAdjustment.factors.join("・")}別の生産性データ(要注意リスト)から算出した目安です。
                </p>
              </div>
            )}

            <div className="panel space-y-2 p-4 lg:col-span-2 xl:col-span-1">
              <h3 className="section-title font-display">
                <IconLabel text="📓 今日の記録" />
              </h3>
              <textarea
                value={dailyJournal}
                onChange={(e) => setDailyJournal(e.target.value)}
                placeholder="作業に縛られない、今日の気づき・メモを自由に書けます"
                rows={2}
                className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
              />
              <p className="text-[11px] text-cream/40">過去の記録は「実績編集」タブの「記録の履歴」から見返せます。</p>
            </div>
          </>
        )}
      </div>
      </div>
      </AkariLayoutSwitch>
      )}
      </>
      )}

      <BottomTabBar
        items={[
          {
            key: "running",
            icon: "▶",
            label: "実行中",
            count: taskCountsByTab.running,
            badge: provisionalActive,
            badgeTitle: "仮計測(未割り当て)が計測中です",
            emphasize: runningTaskIds.size > 0,
          },
          { key: "pending", icon: "📋", label: "予定", count: taskCountsByTab.pending },
          { key: "done", icon: "✅", label: "完了", count: taskCountsByTab.done },
          { key: "board", icon: "🗂️", label: "ボード" },
        ]}
        activeKey={taskViewTab}
        onSelect={(k) => {
          // 過去の日を見ている時にタブを押したら、今日へ戻る
          setPastDate(null);
          setTaskViewTab(k as typeof taskViewTab);
        }}
        style={tabBarStyle as TabBarStyle}
        adaptiveEmphasis={tabBarAdaptiveEmphasis}
        leading={quickStampButtonStr === "true" ? <QuickStampButton onStamp={stampNow} /> : undefined}
        above={justStamped ? <QuickStampSheet key={justStamped.id} stamp={justStamped} onClose={closeStampSheet} /> : undefined}
        running={
          runningStrip && runningStripShown
            ? {
                ...runningStrip,
                onClick: () => {
                  setPastDate(null);
                  setTaskViewTab("running");
                },
                onPause: () => {
                  const t = tasks?.find((x) => x.id === runningStrip.taskId);
                  if (t) pauseTask(t);
                },
                onFinish: () => {
                  const t = tasks?.find((x) => x.id === runningStrip.taskId);
                  if (t) finishTask(t);
                },
                overrunLabel: overrunLabel(wordingThemedMode),
                overrunAnimClass: themedMode ? cardOverrunClass(themedMode) : "card-overrun",
              }
            : null
        }
        progress={
          tabBarProgressStrip
            ? [
                { key: "running", ratio: taskViewTotal > 0 ? taskCountsByTab.running / taskViewTotal : 0, className: "bg-alert" },
                { key: "pending", ratio: taskViewTotal > 0 ? taskCountsByTab.pending / taskViewTotal : 0, className: "bg-cream/40" },
                { key: "done", ratio: taskViewTotal > 0 ? taskCountsByTab.done / taskViewTotal : 0, className: "bg-cream/15" },
              ]
            : undefined
        }
      />

      {showAddDialog && (
        <AddTaskDialog
          date={date}
          provisionalRunning={provisionalActive}
          lastStopTime={effectiveLastStopTime}
          doneTasks={doneTodayUnique}
          methodSuggestions={methodSuggestions}
          onRequestConflictStart={requestStartNew}
          gateStart={gateFirstStart}
          onAdded={(status) => setTaskViewTab(status)}
          onSelectCompleted={(task) => {
            setShowAddDialog(false);
            setRestartChoice(task);
          }}
          templateWeekdayLabel={weekday ? `${WEEKDAY_LABELS[weekday]}曜日` : undefined}
          onGenerateFromTemplate={() => {
            setShowAddDialog(false);
            void requestGenerateFromTemplate();
          }}
          onClose={() => setShowAddDialog(false)}
        />
      )}

      {showDayPlan && <DayPlanModal today={date} onClose={() => setShowDayPlan(false)} />}
      {showTimebox && <TimeboxModal today={date} onClose={() => setShowTimebox(false)} />}
      {timeboxEndPrompt && (
        <Modal title="⏰ 時間です" onClose={() => setTimeboxEndPrompt(null)}>
          <p className="mb-1 text-sm text-cream">
            「{workLabel(timeboxEndPrompt)}」の枠（{timeboxEndPrompt.scheduledTime}〜{timeboxEndPrompt.timeboxEnd}）が終わりました。
          </p>
          <p className="mb-4 text-xs text-cream/60">いいところでも、ここで止めて次へ。続きは別の枠で。</p>
          <div className="flex flex-col gap-2">
            <button className="btn-pill text-sm" onClick={() => resolveTimeboxEnd("stop")}>
              止める（一時停止）
            </button>
            <button className="btn-pill-outline text-sm" onClick={() => resolveTimeboxEnd("extend")}>
              5分だけ延長（後ろの枠も5分ずらす）
            </button>
            <button className="text-xs text-cream/50" onClick={() => resolveTimeboxEnd("continue")}>
              このまま続ける
            </button>
          </div>
        </Modal>
      )}
      {showTomorrowDraft && (
        <TomorrowDraftModal today={date} todayTasks={tasks ?? []} onClose={() => setShowTomorrowDraft(false)} />
      )}
      {showReflection && (
        <EndOfDayReflectionModal
          date={date}
          totalSeconds={todayTotalSeconds}
          doneCount={(tasks ?? []).filter((t) => t.status === "done" && !t.isProvisional).length}
          onClose={() => setShowReflection(false)}
        />
      )}

      {templateConfirm && (
        <TemplateConfirmDialog
          weekday={weekday ?? 1}
          itemCount={templateConfirm.items.length}
          replaceCount={templateConfirm.replaceCount}
          onConfirm={confirmGenerateFromTemplate}
          onClose={() => setTemplateConfirm(null)}
        />
      )}

      {pendingStart && provisionalTask && (
        <ProvisionalConflictDialog
          provisionalTask={provisionalTask}
          variant="start"
          targetName={pendingStart.name}
          onMerge={resolvePendingStartMerge}
          onDiscard={resolvePendingStartDiscard}
          onClose={() => setPendingStart(null)}
        />
      )}

      {restartChoice && (
        <RestartChoiceDialog
          task={restartChoice}
          onContinue={() => {
            const d = restartChoice;
            setRestartChoice(null);
            continueCompletedTask(d);
          }}
          onRestartNew={() => {
            const d = restartChoice;
            setRestartChoice(null);
            restartCompletedTask(d);
          }}
          onClose={() => setRestartChoice(null)}
        />
      )}

      {pendingContinue && provisionalTask && (
        <ProvisionalConflictDialog
          provisionalTask={provisionalTask}
          variant="continue"
          targetName={pendingContinue ? workLabel(pendingContinue) : undefined}
          onMerge={resolvePendingContinueMerge}
          onDiscard={resolvePendingContinueDiscard}
          onClose={() => setPendingContinue(null)}
        />
      )}

      {secondaryProjectsTask && (
        <SecondaryProjectsDialog
          task={secondaryProjectsTask}
          projects={projects ?? []}
          primaryProjectTitle={
            secondaryProjectsTask.projectId ? projectMap.get(secondaryProjectsTask.projectId)?.title ?? "未設定" : "未設定"
          }
          onChange={setSecondaryProjectsTask}
          onClose={() => setSecondaryProjectsTask(null)}
        />
      )}

      {editingTask && (
        <EditTaskDialog
          task={editingTask}
          previousTaskEndedAt={findPreviousTaskEndedAt(editingTask)}
          methodSuggestions={methodSuggestions}
          onSave={async (category, name, actualSeconds, note, method, startedAt, endedAt) => {
            const result = await applyTaskEdit(editingTask, category, name, actualSeconds, note, method, startedAt, endedAt);
            if (result.ok) showUndoToast(`「${name}」を保存しました`);
            return result;
          }}
          onClose={() => setEditingTask(null)}
        />
      )}

      {splittingTask && (
        <SplitDoneTaskDialog
          task={splittingTask}
          masters={allMasterTasks ?? []}
          onSplit={(atMs, second) => splitDoneTask(splittingTask, atMs, second)}
          onClose={() => setSplittingTask(null)}
        />
      )}

      {mergingTask && (
        <MergeDoneTaskDialog
          task={mergingTask}
          candidates={tasksOfDay(mergingTask.date).filter((t) => t.id !== mergingTask.id && t.status === "done" && !t.isProvisional)}
          workLabel={workLabel}
          onMerge={(otherId, nameFrom) => mergeDoneTask(mergingTask, otherId, nameFrom)}
          onClose={() => setMergingTask(null)}
        />
      )}

      {deletingCompletedTask && (
        <DeleteCompletedTaskDialog
          task={deletingCompletedTask}
          onDelete={(deleteRecord, deleteMaster) => {
            deleteCompletedTask(deletingCompletedTask, deleteRecord, deleteMaster);
            setDeletingCompletedTask(null);
          }}
          onClose={() => setDeletingCompletedTask(null)}
        />
      )}

      {addTimeTask && (
        <AddTimeDialog
          taskName={addTimeTask.name}
          gapSeconds={computeUntrackedGapSeconds(tasks ?? [], date, standardWorkStart, standardWorkEnd, now)}
          onConfirm={(seconds) => addTimeToTask(addTimeTask, seconds)}
          onClose={() => setAddTimeTask(null)}
        />
      )}

      {manualFinishTask && (
        <ManualFinishDialog
          taskName={manualFinishTask.name}
          onClose={() => setManualFinishTaskTarget(null)}
          onConfirm={async (seconds) => {
            await manualFinish(manualFinishTask, seconds);
            setManualFinishTaskTarget(null);
          }}
        />
      )}

      {finishAtTask && (
        <FinishAtDialog
          taskName={finishAtTask.name}
          startedAt={finishAtTask.segments[finishAtTask.segments.length - 1]?.start ?? finishAtTask.startedAt ?? Date.now()}
          onClose={() => setFinishAtTask(null)}
          onConfirm={(endAtMs) => {
            finishTask(finishAtTask, endAtMs);
            setFinishAtTask(null);
          }}
        />
      )}

      {breakChecklistRange && (
        <BreakChecklistDialog range={breakChecklistRange} onClose={() => setBreakChecklistRange(null)} />
      )}

      {breakAssignRange && (
        <BreakAssignDialog
          range={breakAssignRange}
          candidateTasks={candidateTasks}
          onAssignExisting={(task) => assignBreakTimeToTask(task, breakAssignRange)}
          onAssignNew={(category, workName) => assignBreakTimeToNewTask(category, workName, breakAssignRange)}
          onClose={() => setBreakAssignRange(null)}
        />
      )}

      {overrunTask && !akariLayout && (
        <OverrunPromptDialog
          task={overrunTask}
          onKeepGoing={async () => {
            const dismissedAt = Date.now();
            overrunDismissedAtRef.current.set(overrunTask.id, dismissedAt);
            await db.dailyTasks.update(overrunTask.id, {
              overrunPromptShown: true,
              overrunPromptDismissedAt: dismissedAt,
            });
            setOverrunTask(null);
          }}
          onFinish={async () => {
            await finishTask(overrunTask);
          }}
        />
      )}

      {pendingConditionStart && (
        <ConditionStartDialog
          onPick={async (level) => {
            const action = pendingConditionStart;
            setPendingConditionStart(null);
            await logCondition(level);
            await action?.();
          }}
          onSkip={async () => {
            const action = pendingConditionStart;
            setPendingConditionStart(null);
            await action?.();
          }}
        />
      )}

      {scheduleConflict && (
        <RunningConflictDialog title="予定の時刻になりました" onResolve={resolveScheduleConflict}>
          予定「{scheduleConflict.task.category} / {workLabel(scheduleConflict.task)}」の時刻になりましたが、
          現在「{scheduleConflict.runningTasks.map((t) => workLabel(t)).join("、")}」を計測中です。
          一時停止してこちらを開始しますか?
        </RunningConflictDialog>
      )}

      {geoArrivalConflict && (
        <RunningConflictDialog title="位置情報: 到着を検知しました" onResolve={resolveGeoArrivalConflict}>
          「{geoArrivalConflict.place.label}」（{geoArrivalConflict.place.category} / {geoArrivalConflict.place.name}）
          への到着を検知しましたが、現在「{geoArrivalConflict.runningTasks.map((t) => workLabel(t)).join("、")}」を計測中です。
          一時停止してこちらを開始しますか?
        </RunningConflictDialog>
      )}

      {projectCascade && (
        <ProjectCascadeDialog
          cascade={projectCascade}
          onCompleteProject={completeLinkedProjectNow}
          onClose={() => setProjectCascade(null)}
        />
      )}
      {activeConfirm && (
        <LinkedCompletionDialog
          confirm={activeConfirm}
          projectMap={projectMap}
          todoTaskMap={todoTaskMap}
          onCompleteTodo={completeLinkedTodo}
          onDone={advanceConfirmQueue}
        />
      )}
      {/* 画面全体にかぶせる超過の枠(position: fixed)。この space-y-4 の先頭に置くと、設定を読み込んで
          themedMode が立った瞬間に「2番目の子」になった見出しへ space-y の margin-top(16px)が付き、
          タブ列の下の余白(12px)と相殺しきれずに中身全体が4px下がっていた(森モードの CLS 0.1)。
          流れに乗らない要素なので、兄弟の余白に影響しない末尾に置く(末尾だと自身に付く margin-top で
          fixed の枠が16px下にずれるので !mt-0 で消す) */}
      {themedMode && (
        <div
          className={`containment-vignette !mt-0 ${va11hallaMode ? "vignette-v11" : ""} ${
            runningOverrunTasks.length > 0 ? "is-active" : ""
          }`}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
