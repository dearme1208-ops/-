"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, uid } from "@/lib/db";
import { useSetting, DEFAULT_WORK_START, DEFAULT_WORK_END } from "@/lib/settings";
import { SETTINGS_CATEGORIES, settingCategoryOf } from "@/lib/settingsCategories";
import { parseBreakRanges, serializeBreakRanges } from "@/lib/breaks";
import { DEFAULT_TAG_PRESETS, parsePresetList, serializePresetList } from "@/lib/todo";
import { DEFAULT_WAITING_NUDGE_DAYS, DEFAULT_WAITING_TAGS } from "@/lib/changeTracking";
import { parseWaitingTags } from "@/lib/waiting";
import { DEFAULT_TROUBLE_DETAIL_OPTIONS } from "@/lib/trouble";
import { BACKUP_VERSION, backupJsonParts, beforeRestoreFileName, exportBackup, importBackup, isNewerBackupVersion, summarizeBackup, type BackupFile } from "@/lib/backup";
import Modal from "@/components/ui/Modal";
import AutoExportPanel from "@/components/AutoExportPanel";
import Icon, { IconLabel } from "@/components/ui/Icon";
import { downloadBackupFile, shareBackupFile } from "@/lib/backupFile";
import {
  chooseAutoBackupFolder,
  clearAutoBackupFolder,
  daysSinceLastBackup,
  getAutoBackupFolderName,
  isAutoBackupSupported,
  runAutoBackup,
} from "@/lib/autoBackup";
import { buildArchive, deleteArchivedItems, isArchiveFile, restoreArchive, type ArchiveFile } from "@/lib/archive";
import { showUndoToast } from "@/lib/toast";
import { isSubmitEnter } from "@/lib/keyboard";
import { downloadBlob, downloadTextFile } from "@/lib/report";
import { todayStr } from "@/lib/time";
import { ACCENT_PRESETS, DEFAULT_ACCENT_RGB } from "@/lib/theme";
import { APP_ICON_OPTIONS, APP_ICON_SETTING_KEY, DEFAULT_APP_ICON, appIconPaths, normalizeAppIcon } from "@/lib/appIcon";
import ConditionGlyph from "@/components/ui/ConditionGlyph";
import { normalizeAddTaskStyle } from "@/components/sections/AddTaskDialog";
import { CONDITION_LEVELS } from "@/lib/condition";
import { parseCategoryRates, serializeCategoryRates } from "@/lib/cost";
import type { BreakRange, TrashItem, TrashKind } from "@/lib/types";
import { deleteFromTrash, restoreFromTrash, TRASH_KEEP_DAYS } from "@/lib/trash";
import { WEEKDAY_JP } from "@/lib/types";
import LifeContextSelect from "@/components/ai/LifeContextSelect";
import { confirmDialog } from "@/components/ui/ConfirmDialog";

export default function SettingsSection({ onOpenTab }: { onOpenTab?: (tab: string) => void } = {}) {
  const [backupStatus, setBackupStatus] = useState("");
  // 保存領域の状態(消されにくくしてあるか・使っている量)。未対応のブラウザではnull
  const [storageInfo, setStorageInfo] = useState<{ persisted: boolean | null; usage: number | null; quota: number | null } | null>(null);
  const [autoBackupFolder, setAutoBackupFolder] = useState<string | null>(null);
  const [autoBackupStatus, setAutoBackupStatus] = useState("");
  // 最後にバックアップしてからの日数。自動バックアップが使えない環境でも
  // 「長らく取っていない」ことだけは気付けるようにするための表示
  const [staleBackupDays, setStaleBackupDays] = useState<number | null>(null);
  const [showMigration, setShowMigration] = useState(false);
  const autoBackupSupported = isAutoBackupSupported();
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [archiveBeforeMonth, setArchiveBeforeMonth] = useState(() => todayStr().slice(0, 7));
  const [archiveStatus, setArchiveStatus] = useState("");
  // ダウンロードしたアーカイブの中身。削除はここに入っている行だけを対象にする
  // (削除ボタンを押した時点で日付から探し直すと、ダウンロードの後に足した行まで消えるため)
  const [archiveExported, setArchiveExported] = useState<ArchiveFile | null>(null);
  const [thresholdMinutesStr, setThresholdMinutesStr] = useSetting("today.untrackedThresholdMinutes", "5");
  const [provisionalEnabledStr, setProvisionalEnabledStr] = useSetting("today.provisionalEnabled", "false");
  const provisionalEnabled = provisionalEnabledStr === "true";
  const [provisionalNotifyEnabledStr, setProvisionalNotifyEnabledStr] = useSetting(
    "today.provisionalNotifyEnabled",
    "true"
  );
  const provisionalNotifyEnabled = provisionalNotifyEnabledStr === "true";
  const [timeboxAutoStopStr, setTimeboxAutoStopStr] = useSetting("today.timeboxAutoStop", "false");
  const timeboxAutoStop = timeboxAutoStopStr === "true";
  const [breakRangesStr, setBreakRangesStr] = useSetting("today.provisionalBreakRanges", "[]");
  const breakRanges = parseBreakRanges(breakRangesStr);
  // チェックリストのテキストエリアは、キー入力のたびにDBへ書き込んで再レンダーすると
  // 日本語IMEの変換が壊れるため、ローカルの下書きとして保持し、フォーカスが外れた時だけ
  // 確定してbreakRangesへ反映する(useDraftSettingと同じ考え方)
  const [checklistDrafts, setChecklistDrafts] = useState<Record<number, string>>({});
  function checklistDraftFor(i: number, range: BreakRange): string {
    return checklistDrafts[i] ?? (range.checklist ?? []).join("\n");
  }
  function commitChecklistDraft(i: number) {
    const text = checklistDrafts[i];
    if (text === undefined) return;
    const items = text
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    updateBreakRange(i, { checklist: items });
  }
  const [provisionalIdleHoursStr, setProvisionalIdleHoursStr] = useSetting("today.provisionalIdleThresholdHours", "3");
  const [geoTrackingEnabledStr, setGeoTrackingEnabledStr] = useSetting("today.geoTrackingEnabled", "false");
  const geoTrackingEnabled = geoTrackingEnabledStr === "true";
  const [geoDistanceThresholdStr, setGeoDistanceThresholdStr] = useSetting("today.geoDistanceThresholdMeters", "200");
  const [geoCategory, setGeoCategory] = useSetting("today.geoCategory", "移動");
  const [geoTaskName, setGeoTaskName] = useSetting("today.geoTaskName", "移動");
  const [geoStillMinutesStr, setGeoStillMinutesStr] = useSetting("today.geoStillMinutes", "10");
  const [geoArrivalEnabledStr, setGeoArrivalEnabledStr] = useSetting("today.geoArrivalEnabled", "false");
  const geoArrivalEnabled = geoArrivalEnabledStr === "true";
  const geoPlaces = useLiveQuery(() => db.geoPlaces.orderBy("createdAt").toArray(), []);
  const [weatherNotifyEnabledStr, setWeatherNotifyEnabledStr] = useSetting("weather.notifyEnabled", "false");
  const weatherNotifyEnabled = weatherNotifyEnabledStr === "true";
  const [weatherLeadHoursStr, setWeatherLeadHoursStr] = useSetting("weather.notifyLeadHours", "3");
  const [weatherThresholdStr, setWeatherThresholdStr] = useSetting("weather.precipThreshold", "50");
  const [newPlaceLabel, setNewPlaceLabel] = useState("");
  const [newPlaceCategory, setNewPlaceCategory] = useState("");
  const [newPlaceName, setNewPlaceName] = useState("");
  const [newPlaceRadius, setNewPlaceRadius] = useState("150");
  const [newPlaceLat, setNewPlaceLat] = useState("");
  const [newPlaceLon, setNewPlaceLon] = useState("");
  const [geoPlaceStatus, setGeoPlaceStatus] = useState("");
  // nullなら新規登録、idが入っていればその地点を編集中（フォームを共用し、保存時の挙動だけ分ける）
  const [editingPlaceId, setEditingPlaceId] = useState<string | null>(null);
  // 天気変化の通知用の登録地点。地点到着検知(geoPlaces)とは別の独立した一覧
  const weatherPlaces = useLiveQuery(() => db.weatherPlaces.orderBy("createdAt").toArray(), []);
  const [newWeatherPlaceLabel, setNewWeatherPlaceLabel] = useState("");
  const [newWeatherPlaceLat, setNewWeatherPlaceLat] = useState("");
  const [newWeatherPlaceLon, setNewWeatherPlaceLon] = useState("");
  const [weatherPlaceStatus, setWeatherPlaceStatus] = useState("");
  const [editingWeatherPlaceId, setEditingWeatherPlaceId] = useState<string | null>(null);
  const [quickStartEnabledStr, setQuickStartEnabledStr] = useSetting("today.quickStartEnabled", "true");
  const quickStartEnabled = quickStartEnabledStr === "true";
  const [emphasizeRunningStr, setEmphasizeRunningStr] = useSetting("today.emphasizeRunning", "false");
  const [addTaskStyleStr, setAddTaskStyle] = useSetting("today.addTaskStyle", "tabs");
  const addTaskStyle = normalizeAddTaskStyle(addTaskStyleStr);
  const emphasizeRunning = emphasizeRunningStr === "true";
  const [showStatusPanelStr, setShowStatusPanelStr] = useSetting("today.showStatusPanel", "true");
  const showStatusPanel = showStatusPanelStr === "true";
  const [showAutoAllocateStr, setShowAutoAllocateStr] = useSetting("today.showAutoAllocate", "true");
  const showAutoAllocate = showAutoAllocateStr === "true";
  const [showSuggestedTaskStr, setShowSuggestedTaskStr] = useSetting("today.showSuggestedTask", "true");
  const showSuggestedTask = showSuggestedTaskStr === "true";
  const [showNextMovePickStr, setShowNextMovePickStr] = useSetting("today.showNextMovePick", "true");
  const showNextMovePick = showNextMovePickStr === "true";
  const [showDailyChallengeStr, setShowDailyChallengeStr] = useSetting("today.showDailyChallenge", "true");
  const [hapticsStr, setHapticsStr] = useSetting("ui.haptics", "true");
  const [runningNotificationStr, setRunningNotificationStr] = useSetting("today.runningNotification", "true");
  const [autoFoldPanelsStr, setAutoFoldPanelsStr] = useSetting("ui.autoFoldPanels", "true");
  const [textScale, setTextScale] = useSetting("ui.textScale", "normal");
  const [showWeeklySummaryStr, setShowWeeklySummaryStr] = useSetting("today.showWeeklySummary", "true");
  const [showTaskClockStr, setShowTaskClockStr] = useSetting("today.showTaskClock", "true");
  const [dayPlanAtRiskStr, setDayPlanAtRiskStr] = useSetting("dayPlan.showAtRisk", "true");
  const showDailyChallenge = showDailyChallengeStr === "true";
  const [showTodayHintStr, setShowTodayHintStr] = useSetting("today.showHint", "true");
  const showTodayHint = showTodayHintStr === "true";
  const [showBackupNudgeStr, setShowBackupNudgeStr] = useSetting("backup.showNudge", "true");
  const showBackupNudge = showBackupNudgeStr === "true";
  const [patternSuggestNotifyEnabledStr, setPatternSuggestNotifyEnabledStr] = useSetting(
    "notify.patternSuggestEnabled",
    "false"
  );
  const patternSuggestNotifyEnabled = patternSuggestNotifyEnabledStr === "true";
  const [masterEditModeStr, setMasterEditModeStr] = useSetting("records.masterEditMode", "relink");
  const [standardWorkStart, setStandardWorkStart] = useSetting("today.standardWorkStart", DEFAULT_WORK_START);
  const [standardWorkEnd, setStandardWorkEnd] = useSetting("today.standardWorkEnd", DEFAULT_WORK_END);
  const [conditionEnabledStr, setConditionEnabledStr] = useSetting("condition.enabled", "true");
  const conditionEnabled = conditionEnabledStr === "true";
  const [simpleButtonsStr, setSimpleButtonsStr] = useSetting("today.simpleButtons", "false");
  const simpleButtons = simpleButtonsStr === "true";
  const [tabBarStyle, setTabBarStyle] = useSetting("ui.bottomTabBarStyle", "pill");
  const [tabBarProgressStripStr, setTabBarProgressStripStr] = useSetting("today.tabBarProgressStrip", "false");
  const tabBarProgressStrip = tabBarProgressStripStr === "true";
  const [tabBarAdaptiveEmphasisStr, setTabBarAdaptiveEmphasisStr] = useSetting("ui.bottomTabBarAdaptiveEmphasis", "false");
  const tabBarAdaptiveEmphasis = tabBarAdaptiveEmphasisStr === "true";
  const [quickStampButtonStr, setQuickStampButtonStr] = useSetting("today.quickStampButton", "true");
  const quickStampButton = quickStampButtonStr === "true";
  const [todoBottomViewBarStr, setTodoBottomViewBarStr] = useSetting("todo.bottomViewBar", "false");
  const todoBottomViewBar = todoBottomViewBarStr === "true";
  const [growthStageEnabledStr, setGrowthStageEnabledStr] = useSetting("today.growthStageEnabled", "true");
  const growthStageEnabled = growthStageEnabledStr === "true";
  const [conditionIconStyle, setConditionIconStyle] = useSetting("condition.iconStyle", "custom");
  const [autoImportantTag, setAutoImportantTag] = useSetting("todo.autoImportantTag", "対応中");
  // タブを分類ごとの2段にまとめるか(app/page.tsx)
  const [groupTabsStr, setGroupTabsStr] = useSetting("ui.groupTabs", "true");
  const [tagPresetsJson, setTagPresetsJson] = useSetting("todo.tagPresets", JSON.stringify(DEFAULT_TAG_PRESETS));
  // 相手の返事待ちとみなす対応状況と、何日目から催促の目安を出すか(lib/changeTracking.ts)
  const [waitingTagsJson, setWaitingTagsJson] = useSetting("todo.waitingTags", JSON.stringify(DEFAULT_WAITING_TAGS));
  const waitingTags = useMemo(() => parseWaitingTags(waitingTagsJson, DEFAULT_WAITING_TAGS), [waitingTagsJson]);
  const [waitingNudgeDaysStr, setWaitingNudgeDaysStr] = useSetting("todo.waitingNudgeDays", String(DEFAULT_WAITING_NUDGE_DAYS));
  const tagPresets = useMemo(() => parsePresetList(tagPresetsJson), [tagPresetsJson]);
  const [categoryPresetsJson, setCategoryPresetsJson] = useSetting("todo.categoryPresets", "[]");
  const categoryPresets = useMemo(() => parsePresetList(categoryPresetsJson), [categoryPresetsJson]);
  const [showCompletedSubtasksStr, setShowCompletedSubtasksStr] = useSetting("todo.showCompletedSubtasks", "true");
  const showCompletedSubtasks = showCompletedSubtasksStr === "true";
  const [showCompletedStagesStr, setShowCompletedStagesStr] = useSetting("projects.showCompletedStages", "true");
  const showCompletedStages = showCompletedStagesStr === "true";
  const [csvToolsTodayStr, setCsvToolsTodayStr] = useSetting("csvTools.today", "true");
  const [csvToolsTodoStr, setCsvToolsTodoStr] = useSetting("csvTools.todo", "true");
  const [csvToolsProjectsStr, setCsvToolsProjectsStr] = useSetting("csvTools.projects", "true");
  const [csvToolsMasterStr, setCsvToolsMasterStr] = useSetting("csvTools.master", "true");
  const [csvToolsTemplateStr, setCsvToolsTemplateStr] = useSetting("csvTools.template", "true");
  const [csvToolsRecordsStr, setCsvToolsRecordsStr] = useSetting("csvTools.records", "true");
  const [powerproMenuStr, setPowerproMenuStr] = useSetting("powerpro.mainMenu", "true");
  const powerproMenu = powerproMenuStr === "true";
  const csvToolSettings = [
    { label: "本日の作業（予定CSV）", valueStr: csvToolsTodayStr, setValueStr: setCsvToolsTodayStr },
    { label: "ToDo", valueStr: csvToolsTodoStr, setValueStr: setCsvToolsTodoStr },
    { label: "案件", valueStr: csvToolsProjectsStr, setValueStr: setCsvToolsProjectsStr },
    { label: "作業マスタ", valueStr: csvToolsMasterStr, setValueStr: setCsvToolsMasterStr },
    { label: "曜日別テンプレート", valueStr: csvToolsTemplateStr, setValueStr: setCsvToolsTemplateStr },
    { label: "実績編集", valueStr: csvToolsRecordsStr, setValueStr: setCsvToolsRecordsStr },
  ];
  const [todoReminderEnabledStr, setTodoReminderEnabledStr] = useSetting("todo.reminderEnabled", "true");
  const todoReminderEnabled = todoReminderEnabledStr === "true";
  const [todoReminderDaysBefore, setTodoReminderDaysBefore] = useSetting("todo.reminderDaysBefore", "1");
  const [voiceEnabledStr, setVoiceEnabledStr] = useSetting("today.voiceEnabled", "false");
  const voiceEnabled = voiceEnabledStr === "true";
  const [handsFreeEnabledStr, setHandsFreeEnabledStr] = useSetting("today.handsFreeEnabled", "false");
  const handsFreeEnabled = handsFreeEnabledStr === "true";
  const [defaultHourlyRateStr, setDefaultHourlyRateStr] = useSetting("cost.defaultHourlyRate", "");
  const [categoryRatesJson, setCategoryRatesJson] = useSetting("cost.categoryRates", "{}");
  const categoryRates = useMemo(() => parseCategoryRates(categoryRatesJson), [categoryRatesJson]);
  const [newRateCategory, setNewRateCategory] = useState("");
  const [newRateAmount, setNewRateAmount] = useState("");

  // 設定の一覧から1件消した後の「元に戻す」。戻すまでに別の変更があれば(今の値が消した直後の値と
  // 違えば)、新しい内容を古い控えで上書きしないよう何もしない
  function undoSettingChange(message: string, key: string, before: string, after: string) {
    showUndoToast(message, async () => {
      const current = (await db.settings.get(key))?.value;
      if (current !== after) return;
      await db.settings.put({ key, value: before });
    });
  }

  function addCategoryRate() {
    const cat = newRateCategory.trim();
    const amount = Number(newRateAmount);
    if (!cat || !Number.isFinite(amount) || amount < 0) return;
    setCategoryRatesJson(serializeCategoryRates({ ...categoryRates, [cat]: amount }));
    setNewRateCategory("");
    setNewRateAmount("");
  }
  function removeCategoryRate(cat: string) {
    const next = { ...categoryRates };
    delete next[cat];
    const after = serializeCategoryRates(next);
    setCategoryRatesJson(after);
    undoSettingChange(`「${cat}」の単価を削除しました`, "cost.categoryRates", categoryRatesJson, after);
  }

  function addTagPreset(value: string) {
    if (tagPresets.includes(value)) return;
    setTagPresetsJson(serializePresetList([...tagPresets, value]));
  }
  function removeTagPreset(value: string) {
    setTagPresetsJson(serializePresetList(tagPresets.filter((v) => v !== value)));
    if (autoImportantTag === value) setAutoImportantTag("");
  }
  // 対応状況の並び順は、サブタスク・案件の段階から親へ自動で対応状況を反映する際の
  // 優先度としても使う(先頭ほど優先度が高い)ため、増減だけでなく並び替えができる必要がある
  function moveTagPreset(value: string, direction: -1 | 1) {
    const i = tagPresets.indexOf(value);
    const j = i + direction;
    if (i === -1 || j < 0 || j >= tagPresets.length) return;
    const next = [...tagPresets];
    [next[i], next[j]] = [next[j], next[i]];
    setTagPresetsJson(serializePresetList(next));
  }
  function addCategoryPreset(value: string) {
    if (categoryPresets.includes(value)) return;
    setCategoryPresetsJson(serializePresetList([...categoryPresets, value]));
  }
  function removeCategoryPreset(value: string) {
    setCategoryPresetsJson(serializePresetList(categoryPresets.filter((v) => v !== value)));
  }
  const [troubleDetailOptionsJson, setTroubleDetailOptionsJson] = useSetting(
    "trouble.detailOptions",
    JSON.stringify(DEFAULT_TROUBLE_DETAIL_OPTIONS)
  );
  const troubleDetailOptions = useMemo(() => parsePresetList(troubleDetailOptionsJson), [troubleDetailOptionsJson]);
  function addTroubleDetailOption(value: string) {
    if (troubleDetailOptions.includes(value)) return;
    setTroubleDetailOptionsJson(serializePresetList([...troubleDetailOptions, value]));
  }
  function removeTroubleDetailOption(value: string) {
    setTroubleDetailOptionsJson(serializePresetList(troubleDetailOptions.filter((v) => v !== value)));
  }
  const [afterHoursCutoff, setAfterHoursCutoff] = useSetting("report.afterHoursCutoff", "18:00");
  const [weeklyAfterHoursNotifyEnabledStr, setWeeklyAfterHoursNotifyEnabledStr] = useSetting(
    "notify.afterHoursWeeklyEnabled",
    "false"
  );
  const weeklyAfterHoursNotifyEnabled = weeklyAfterHoursNotifyEnabledStr === "true";
  const [weeklyAfterHoursThresholdStr, setWeeklyAfterHoursThresholdStr] = useSetting(
    "notify.afterHoursWeeklyThresholdHours",
    "5"
  );
  const [accentRgb, setAccentRgb] = useSetting("theme.accentRgb", DEFAULT_ACCENT_RGB);
  const [appIconRaw, setAppIcon] = useSetting(APP_ICON_SETTING_KEY, DEFAULT_APP_ICON);
  const appIcon = normalizeAppIcon(appIconRaw);
  const [fontScale, setFontScale] = useSetting("accessibility.fontScale", "md");
  const [highContrastStr, setHighContrastStr] = useSetting("accessibility.highContrast", "false");
  const highContrast = highContrastStr === "true";
  const [weekViewMode, setWeekViewMode] = useSetting("calendar.weekViewMode", "fixedStart");
  const [weekStartDayStr, setWeekStartDayStr] = useSetting("calendar.weekStartDay", "0");
  const [dailySummaryEnabledStr, setDailySummaryEnabledStr] = useSetting("notify.dailySummaryEnabled", "false");
  const dailySummaryEnabled = dailySummaryEnabledStr === "true";
  const [dailySummaryTime, setDailySummaryTime] = useSetting("notify.dailySummaryTime", "18:00");
  const [morningDigestEnabledStr, setMorningDigestEnabledStr] = useSetting("notify.morningDigestEnabled", "false");
  const morningDigestEnabled = morningDigestEnabledStr === "true";
  const [morningDigestTime, setMorningDigestTime] = useSetting("notify.morningDigestTime", "08:00");
  const [monthlySummaryEnabledStr, setMonthlySummaryEnabledStr] = useSetting("notify.monthlySummaryEnabled", "false");
  const monthlySummaryEnabled = monthlySummaryEnabledStr === "true";
  const [shortcutsEnabledStr, setShortcutsEnabledStr] = useSetting("today.shortcutsEnabled", "true");
  const shortcutsEnabled = shortcutsEnabledStr === "true";
  const [dailyGoalHoursStr, setDailyGoalHoursStr] = useSetting("report.dailyGoalHours", "");
  const [weeklyGoalHoursStr, setWeeklyGoalHoursStr] = useSetting("report.weeklyGoalHours", "");
  const [monthlyGoalHoursStr, setMonthlyGoalHoursStr] = useSetting("report.monthlyGoalHours", "");
  const [staleMasterDaysStr, setStaleMasterDaysStr] = useSetting("master.staleDays", "90");

  function addBreakRange() {
    setBreakRangesStr(serializeBreakRanges([...breakRanges, { start: "12:00", end: "13:00" }]));
  }
  function updateBreakRange(index: number, patch: Partial<BreakRange>) {
    const next = breakRanges.map((r, i) => (i === index ? { ...r, ...patch } : r));
    setBreakRangesStr(serializeBreakRanges(next));
  }
  function removeBreakRange(index: number) {
    const r = breakRanges[index];
    const after = serializeBreakRanges(breakRanges.filter((_, i) => i !== index));
    setBreakRangesStr(after);
    if (r) undoSettingChange(`休憩 ${r.start}〜${r.end} を削除しました`, "today.provisionalBreakRanges", breakRangesStr, after);
  }

  // 地点登録フォームの緯度・経度に、今いる場所の座標を自動入力する
  // （利用者が緯度経度を自分で調べて入力するのは非現実的なため、現在地から登録できるようにする）
  function useCurrentLocationForNewPlace() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoPlaceStatus("この端末・ブラウザは位置情報の取得に対応していません");
      return;
    }
    setGeoPlaceStatus("現在地を取得中...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNewPlaceLat(pos.coords.latitude.toFixed(6));
        setNewPlaceLon(pos.coords.longitude.toFixed(6));
        setGeoPlaceStatus("現在地を取得しました。内容を確認して登録してください。");
      },
      () => setGeoPlaceStatus("現在地を取得できませんでした（権限をご確認ください）"),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }

  function resetGeoPlaceForm() {
    setNewPlaceLabel("");
    setNewPlaceCategory("");
    setNewPlaceName("");
    setNewPlaceRadius("150");
    setNewPlaceLat("");
    setNewPlaceLon("");
    setEditingPlaceId(null);
  }

  // 既存地点の「編集」を押した際、フォームにその地点の内容を読み込む（保存はaddGeoPlaceが分岐して行う）
  function startEditGeoPlace(place: NonNullable<typeof geoPlaces>[number]) {
    setNewPlaceLabel(place.label);
    setNewPlaceCategory(place.category);
    setNewPlaceName(place.name);
    setNewPlaceRadius(String(place.radiusMeters));
    setNewPlaceLat(String(place.lat));
    setNewPlaceLon(String(place.lon));
    setEditingPlaceId(place.id);
    setGeoPlaceStatus("");
  }

  async function addGeoPlace() {
    const lat = Number(newPlaceLat);
    const lon = Number(newPlaceLon);
    const radius = Math.max(10, Number(newPlaceRadius) || 150);
    if (!newPlaceLabel.trim() || !newPlaceCategory.trim() || !newPlaceName.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setGeoPlaceStatus("地点名・区分・作業名・緯度経度（現在地を登録）を入力してください。");
      return;
    }
    if (editingPlaceId) {
      await db.geoPlaces.update(editingPlaceId, {
        label: newPlaceLabel.trim(),
        lat,
        lon,
        radiusMeters: radius,
        category: newPlaceCategory.trim(),
        name: newPlaceName.trim(),
      });
      resetGeoPlaceForm();
      setGeoPlaceStatus("地点を更新しました。");
      return;
    }
    await db.geoPlaces.add({
      id: uid(),
      label: newPlaceLabel.trim(),
      lat,
      lon,
      radiusMeters: radius,
      category: newPlaceCategory.trim(),
      name: newPlaceName.trim(),
      createdAt: Date.now(),
    });
    resetGeoPlaceForm();
    setGeoPlaceStatus("地点を登録しました。");
  }

  async function removeGeoPlace(id: string) {
    const snapshot = await db.geoPlaces.get(id);
    await db.geoPlaces.delete(id);
    if (editingPlaceId === id) resetGeoPlaceForm();
    if (snapshot) {
      showUndoToast(`地点「${snapshot.label}」を削除しました`, async () => {
        if (!(await db.geoPlaces.get(id))) await db.geoPlaces.add(snapshot);
      });
    }
  }

  // 天気変化通知用の地点登録フォームに、今いる場所の座標を自動入力する
  function useCurrentLocationForNewWeatherPlace() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setWeatherPlaceStatus("この端末・ブラウザは位置情報の取得に対応していません");
      return;
    }
    setWeatherPlaceStatus("現在地を取得中...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setNewWeatherPlaceLat(pos.coords.latitude.toFixed(6));
        setNewWeatherPlaceLon(pos.coords.longitude.toFixed(6));
        setWeatherPlaceStatus("現在地を取得しました。内容を確認して登録してください。");
      },
      () => setWeatherPlaceStatus("現在地を取得できませんでした（権限をご確認ください）"),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  }

  function resetWeatherPlaceForm() {
    setNewWeatherPlaceLabel("");
    setNewWeatherPlaceLat("");
    setNewWeatherPlaceLon("");
    setEditingWeatherPlaceId(null);
  }

  function startEditWeatherPlace(place: NonNullable<typeof weatherPlaces>[number]) {
    setNewWeatherPlaceLabel(place.label);
    setNewWeatherPlaceLat(String(place.lat));
    setNewWeatherPlaceLon(String(place.lon));
    setEditingWeatherPlaceId(place.id);
    setWeatherPlaceStatus("");
  }

  async function addWeatherPlace() {
    const lat = Number(newWeatherPlaceLat);
    const lon = Number(newWeatherPlaceLon);
    if (!newWeatherPlaceLabel.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setWeatherPlaceStatus("地点名・緯度経度（現在地を登録）を入力してください。");
      return;
    }
    if (editingWeatherPlaceId) {
      await db.weatherPlaces.update(editingWeatherPlaceId, {
        label: newWeatherPlaceLabel.trim(),
        lat,
        lon,
      });
      resetWeatherPlaceForm();
      setWeatherPlaceStatus("地点を更新しました。");
      return;
    }
    await db.weatherPlaces.add({
      id: uid(),
      label: newWeatherPlaceLabel.trim(),
      lat,
      lon,
      createdAt: Date.now(),
    });
    resetWeatherPlaceForm();
    setWeatherPlaceStatus("地点を登録しました。");
  }

  async function removeWeatherPlace(id: string) {
    const snapshot = await db.weatherPlaces.get(id);
    await db.weatherPlaces.delete(id);
    if (editingWeatherPlaceId === id) resetWeatherPlaceForm();
    if (snapshot) {
      showUndoToast(`地点「${snapshot.label}」を削除しました`, async () => {
        if (!(await db.weatherPlaces.get(id))) await db.weatherPlaces.add(snapshot);
      });
    }
  }

  // 保存先の指定と最終バックアップ日は非同期・localStorage経由なので、描画後に読み直す
  useEffect(() => {
    void getAutoBackupFolderName().then(setAutoBackupFolder);
    setStaleBackupDays(daysSinceLastBackup());
  }, []);

  async function loadStorageInfo() {
    try {
      if (typeof navigator === "undefined" || !navigator.storage) return;
      const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : null;
      const est = navigator.storage.estimate ? await navigator.storage.estimate() : null;
      setStorageInfo({ persisted, usage: est?.usage ?? null, quota: est?.quota ?? null });
    } catch {
      setStorageInfo(null);
    }
  }
  useEffect(() => {
    void loadStorageInfo();
  }, []);

  async function requestPersist() {
    try {
      const ok = await navigator.storage.persist();
      setBackupStatus(
        ok
          ? "このブラウザでは、容量が減っても保存が消されにくくなりました。"
          : "ブラウザに断られました。ホーム画面に追加してから、もう一度お試しください（それでも断られる場合は、こまめにバックアップしてください）。"
      );
    } catch (e) {
      setBackupStatus(`設定できませんでした: ${e instanceof Error ? e.message : String(e)}`);
    }
    void loadStorageInfo();
  }

  async function downloadBackup() {
    try {
      setBackupStatus(await downloadBackupFile());
      setStaleBackupDays(daysSinceLastBackup());
    } catch (e) {
      // 書き出しの失敗(データが大きすぎる・保存領域の読み出しエラー等)を黙って通すと、
      // 控えが取れていないのに取れたつもりになる。画面上部のボタンは近くに状況の表示が
      // 無いので、その場の表示に加えてトーストでも知らせる
      const message = `控えを作れませんでした: ${e instanceof Error ? e.message : String(e)}`;
      setBackupStatus(message);
      showUndoToast(message, undefined, 10000);
    }
  }

  async function chooseAutoBackup() {
    try {
      const name = await chooseAutoBackupFolder();
      if (!name) return;
      setAutoBackupFolder(name);
      // 選んだ直後に1本書いて、本当に書ける場所かどうかをその場で確かめる
      const result = await runAutoBackup({ force: true, interactive: true });
      setAutoBackupStatus(result.message);
      setStaleBackupDays(daysSinceLastBackup());
    } catch {
      // フォルダ選択のキャンセル。何も言わない
    }
  }

  async function runAutoBackupNow() {
    const result = await runAutoBackup({ force: true, interactive: true });
    setAutoBackupStatus(result.message);
    setStaleBackupDays(daysSinceLastBackup());
  }

  async function disableAutoBackup() {
    await clearAutoBackupFolder();
    setAutoBackupFolder(null);
    setAutoBackupStatus("保存先の指定を解除しました。");
  }

  // バックエンド・クラウド同期を持たないこのアプリで、他の自分の端末にその場でデータを
  // 移したい場合向け。OSの共有機能(AirDrop/近くのデバイス/Bluetooth等)経由でファイルを
  // 直接渡せるので、サーバーを介さず「今だけ・この2台だけ」で完結する
  async function shareBackup() {
    try {
      setBackupStatus(await shareBackupFile());
      setStaleBackupDays(daysSinceLastBackup());
    } catch (e) {
      // 共有の画面をユーザーが閉じた場合(AbortError)はエラー表示は不要。
      // それ以外(ファイルを作れなかった等)は控えが取れていないので知らせる
      if (e instanceof Error && e.name === "AbortError") return;
      setBackupStatus(`控えを作れませんでした: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function restoreBackup(file: File) {
    let data: BackupFile;
    try {
      data = JSON.parse(await file.text());
    } catch {
      setBackupStatus("ファイルを読み込めませんでした（バックアップのファイルではないか、壊れているか、大きすぎる可能性があります）。");
      return;
    }
    // 月次アーカイブのファイルもここで受け付ける。全体のバックアップとは形が違うため以前は
    // 弾いており、アーカイブして削除した実績を戻す手段が無かった。
    // アーカイブは今のデータに足すだけで何も消さないので、置き換えの確認は挟まない
    if (isArchiveFile(data)) {
      try {
        const { restoredRecords, restoredDailyTasks, skippedExisting } = await restoreArchive(data);
        setBackupStatus(
          `古いデータの書き出しファイルから実績${restoredRecords}件・作業${restoredDailyTasks}件を戻しました` +
            (skippedExisting > 0 ? `（すでにある${skippedExisting}件は今の内容のまま残しました）。` : "。")
        );
      } catch (e) {
        setBackupStatus(`書き出しファイルを戻せませんでした（今のデータは変わっていません）: ${e instanceof Error ? e.message : String(e)}`);
      }
      return;
    }
    if (!data || data.app !== "koutei-hyo" || !data.tables) {
      setBackupStatus("このアプリのバックアップファイルではないようです。");
      return;
    }
    // 置き換わるのは「このファイルに入っている種類のデータ」だけ(古い形式のバックアップに
    // 無い種類は今のまま残る)。何がいつの時点の内容に置き換わるのかを、押す前に見せる
    const fileVersion = typeof data.version === "number" ? data.version : null;
    // 新しい版のアプリで取った控えは、この版が知らない形式の中身を取りこぼすので受け付けない
    if (isNewerBackupVersion(data)) {
      setBackupStatus(
        `このファイルは新しい版のアプリで作られています（ファイルの形式: version ${fileVersion}、この版が読めるのは version ${BACKUP_VERSION} まで）。アプリを再読み込みして最新にしてから、もう一度復元してください。今のデータは変わっていません。`
      );
      return;
    }
    const exportedAt = new Date(data.exportedAt);
    const exportedText = data.exportedAt && !Number.isNaN(exportedAt.getTime()) ? exportedAt.toLocaleString("ja-JP") : "不明";
    const summaryText = summarizeBackup(data)
      .map(({ label, count }) => `${label} ${count === null ? "なし(今のまま残ります)" : `${count}件`}`)
      .join("\n");
    if (
      !(await confirmDialog({
        title: "バックアップから復元しますか？",
        body:
          `このファイルの内容で、今のデータを置き換えます。\n\n` +
          `控えを取った日時: ${exportedText}\nファイルの形式: version ${fileVersion ?? "不明"}\n${summaryText}\n\n` +
          `・ファイルに入っていない種類のデータは今のまま残ります。\n` +
          `・置き換える前に、今のデータを「koutei-hyo_before-restore_日時.json」として自動でダウンロードします。戻したくなったら、そのファイルを復元してください。`,
        okLabel: "復元する",
        danger: true,
      }))
    ) {
      return;
    }
    // 置き換える前に今のデータを自動で控える。控えが作れなければ復元しない(戻す手段が無くなるため)
    try {
      downloadBlob(beforeRestoreFileName(), new Blob(backupJsonParts(await exportBackup()), { type: "text/plain;charset=utf-8" }));
    } catch (e) {
      setBackupStatus(`復元前の控えを作れなかったので、復元を取りやめました（今のデータは変わっていません）: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    let result: Awaited<ReturnType<typeof importBackup>>;
    try {
      result = await importBackup(data);
    } catch (e) {
      // 復元は1つの処理としてまとめて行うので、途中で失敗しても今のデータはそのまま残る
      setBackupStatus(`復元できませんでした（今のデータは変わっていません）: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const { restoredRows, skippedTables, droppedRows } = result;
    const skippedNote =
      skippedTables.length > 0
        ? `（このアプリが対応していない${skippedTables.length}種類のデータは復元できませんでした。アプリを最新にしてからやり直してください）`
        : "";
    const droppedNote = droppedRows > 0 ? `（idが無く読めない${droppedRows}件は飛ばしました）` : "";
    setBackupStatus(
      `復元しました（${restoredRows}件のデータ）。エクスポート日時: ${data.exportedAt}${skippedNote}${droppedNote}。復元前のデータは before-restore のファイルに控えてあります。`
    );
  }

  async function exportArchive() {
    const beforeDate = `${archiveBeforeMonth}-01`;
    const data = await buildArchive(beforeDate);
    if (data.records.length === 0 && data.dailyTasks.length === 0) {
      setArchiveStatus("対象期間のデータはありません。");
      setArchiveExported(null);
      return;
    }
    downloadTextFile(`koutei-hyo_archive_before-${archiveBeforeMonth}.json`, JSON.stringify(data, null, 2));
    setArchiveStatus(
      `実績${data.records.length}件、作業${data.dailyTasks.length}件をダウンロードしました。内容を確認してから削除を実行してください。`
    );
    setArchiveExported(data);
  }

  async function deleteArchive() {
    if (!archiveExported) return;
    if (
      !(await confirmDialog({
        title: "古いデータを削除しますか？",
        body: `${archiveBeforeMonth}より前の実績・作業を削除します。ダウンロードしたファイルは保存済みですか？この操作は元に戻せません。`,
        okLabel: "削除する",
        danger: true,
      }))
    ) {
      return;
    }
    const { deletedRecords, deletedDailyTasks, keptChanged } = await deleteArchivedItems(archiveExported);
    setArchiveStatus(
      `削除しました（実績${deletedRecords}件、作業${deletedDailyTasks}件）。` +
        (keptChanged > 0 ? `ダウンロードの後に書き換えられた${keptChanged}件は、ファイルの内容と違うため残しました。` : "")
    );
    setArchiveExported(null);
  }

  // ---- 設定の検索・目次 ----
  // 設定項目は数が多く、この画面だけで1万px近くになる。各項目はreturn直下の
  // <div className="panel">が1つずつ対応しているので、それをDOMの直接の子として走査し、
  // 見出し(h3)を目次に、本文の文字列を検索対象にする。JSXを組み替えずに済ませるため、
  // 絞り込みは各パネルのstyle.displayを直接切り替える方式にしてある
  const panelsRef = useRef<HTMLDivElement>(null);
  const [settingsQuery, setSettingsQuery] = useState("");
  // 分類での絞り込み("all"=すべて)。分類は見出しから決まる(lib/settingsCategories.ts)。
  // 最後に選んだ分類を覚えておき、次に開いた時もそこから始める
  // 押した瞬間に絞り込みを反映し(保存の完了を待たない)、次に開いた時のために覚えておく
  const [savedCategory, saveCategory] = useSetting("settings.lastCategory", "all");
  const [pickedCategory, setPickedCategory] = useState<string | null>(null);
  const settingsCategoryRaw = pickedCategory ?? savedCategory;
  function setSettingsCategory(key: string) {
    setPickedCategory(key);
    void saveCategory(key);
  }
  // 分類表から消えた分類を覚えていた時に、全部のパネルが隠れたままにならないよう「すべて」に戻す
  const settingsCategory = SETTINGS_CATEGORIES.some((c) => c.key === settingsCategoryRaw) ? settingsCategoryRaw : "all";
  const [showSettingsIndex, setShowSettingsIndex] = useState(false);
  const [settingsHeadings, setSettingsHeadings] = useState<string[]>([]);
  const [matchedHeadings, setMatchedHeadings] = useState<string[]>([]);

  function settingPanels(): HTMLElement[] {
    const root = panelsRef.current;
    if (!root) return [];
    return [...root.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains("panel") && !el.hasAttribute("data-settings-nav")
    );
  }

  // 中身の描画が終わってから見出しを拾う。設定値によって出入りするパネルもあるので
  // 描画のたびに拾い直すが、毎回新しい配列を入れると更新が止まらなくなるため、
  // 中身が変わった時だけ差し替える
  useEffect(() => {
    const heads = settingPanels()
      .map((el) => el.querySelector("h3")?.textContent?.trim() ?? "")
      .filter(Boolean);
    setSettingsHeadings((prev) => (prev.join(" ") === heads.join(" ") ? prev : heads));
  });

  // 検索の絞り込み。Reactはこれらのパネルにstyleを渡していないため、ここで直接
  // display を書き換えても再描画で消えない。描画のたびに当て直して自己修復させる
  useLayoutEffect(() => {
    const q = settingsQuery.trim().toLowerCase();
    const matched: string[] = [];
    for (const el of settingPanels()) {
      const heading = el.querySelector("h3")?.textContent?.trim() ?? "";
      const hit =
        (q === "" || (el.textContent ?? "").toLowerCase().includes(q)) &&
        (settingsCategory === "all" || settingCategoryOf(heading) === settingsCategory);
      el.style.display = hit ? "" : "none";
      if (hit && heading) matched.push(heading);
    }
    setMatchedHeadings((prev) => (prev.join("\u0000") === matched.join("\u0000") ? prev : matched));
  });

  function scrollToSetting(heading: string) {
    const target = settingPanels().find((el) => el.querySelector("h3")?.textContent?.trim() === heading);
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    // どこへ飛んだか分かるように一瞬だけ縁を光らせる
    target.animate(
      [{ boxShadow: "0 0 0 2px rgb(var(--accent-rgb) / 0.9)" }, { boxShadow: "0 0 0 2px rgb(var(--accent-rgb) / 0)" }],
      { duration: 1400, easing: "ease-out" }
    );
  }

  return (
    <div className="space-y-4" ref={panelsRef}>
      <h2 className="font-display text-lg font-bold">設定</h2>

      {/* データはこの端末の中にしかないので、最後に控えを取った日を設定の一番上に出し、
          機種変更・2台目への引き継ぎを手順どおりに進められる入口を置く */}
      <div
        className={`panel flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm ${
          staleBackupDays === null || staleBackupDays >= 14 ? "border border-alert/50" : ""
        }`}
        data-testid="backup-status"
      >
        <span className={staleBackupDays === null || staleBackupDays >= 14 ? "font-bold text-alert" : "text-cream/80"}>
          <Icon emoji="💾" /> 最後の控え:{" "}
          {staleBackupDays === null ? "まだありません" : staleBackupDays === 0 ? "今日" : `${staleBackupDays}日前`}
        </span>
        <span className="flex flex-wrap gap-2">
          <button className="btn-pill-outline px-3 py-1 text-xs" onClick={downloadBackup}>
            今すぐ控えを取る
          </button>
          <button className="btn-pill px-3 py-1 text-xs" onClick={() => setShowMigration(true)}>
            <IconLabel text="📦 機種変更・引き継ぎ" />
          </button>
        </span>
      </div>
      {showMigration && (
        <Modal title="📦 機種変更・2台目への引き継ぎ" onClose={() => setShowMigration(false)}>
          <ol className="space-y-3 text-sm" data-testid="migration-guide">
            <li className="rounded-lg border border-cream/15 p-3">
              <div className="font-bold text-cream">① いまの端末で、引き継ぎ用ファイルを作る</div>
              <p className="mt-1 text-xs text-cream/65">
                すべての記録・ToDo・案件・設定が1つのファイルに入ります。共有できる端末では、そのまま新しい端末へ送れます(AirDrop・近くのデバイス・メールなど)。
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn-pill px-3 py-1.5 text-xs" onClick={shareBackup}>
                  📤 ファイルを作って送る
                </button>
                <button className="btn-pill-outline px-3 py-1.5 text-xs" onClick={downloadBackup}>
                  ⬇ ファイルを保存する
                </button>
              </div>
              {backupStatus && <p className="mt-1 text-xs text-cream/65">{backupStatus}</p>}
            </li>
            <li className="rounded-lg border border-cream/15 p-3">
              <div className="font-bold text-cream">② 新しい端末で工程表を開く</div>
              <p className="mt-1 text-xs text-cream/65">
                同じアドレスをブラウザで開き、必要ならホーム画面に追加します。送ったファイルは「ファイル」アプリやダウンロードに入っています。
              </p>
            </li>
            <li className="rounded-lg border border-cream/15 p-3">
              <div className="font-bold text-cream">③ 新しい端末で、そのファイルを読み込む</div>
              <p className="mt-1 text-xs text-cream/65">
                新しい端末の「設定 → 📦 機種変更・引き継ぎ」で下のボタンを押し、ファイルを選びます。新しい端末の中身は、ファイルの内容に置き換わります。
              </p>
              <label className="btn-pill-outline mt-2 cursor-pointer px-3 py-1.5 text-xs">
                📥 ファイルを読み込む（新しい端末で）
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) restoreBackup(file);
                    e.target.value = "";
                  }}
                />
              </label>
            </li>
          </ol>
        </Modal>
      )}

      {/* 設定は30項目以上あって縦に1万px近くなるため、目的の項目まで辿り着くための
          検索と目次を先頭に置く。各項目は下のパネルの直接の子として並んでいるので、
          検索は見出し・本文の文字列で絞り込み、目次は見出しをそのまま並べる */}
      <div className="panel space-y-2 p-4" data-settings-nav>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={settingsQuery}
            onChange={(e) => setSettingsQuery(e.target.value)}
            placeholder="🔍 設定を検索（例: 通知、色、残業）"
            className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-3 py-2 text-sm text-cream"
          />
          {settingsQuery && (
            <button className="btn-pill-outline text-xs" onClick={() => setSettingsQuery("")}>
              クリア
            </button>
          )}
          <button className="btn-pill-outline text-xs" onClick={() => setShowSettingsIndex((v) => !v)}>
            目次 {showSettingsIndex ? "▲" : "▼"}
          </button>
        </div>
        {/* 分類で絞り込む。35項目を1列に並べると目的の項目を探すのに何画面もスクロールするため */}
        {/* スマホでは横にすべらせる1行にし、最初の設定項目が画面の上の方に来るようにする */}
        <div
          className="scroll-fade-right -mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>button]:shrink-0 [&>button]:snap-start [&>button]:whitespace-nowrap"
          role="group"
          aria-label="設定の分類"
          onScroll={(e) => {
            // 右端まで送ったら、続きがあることを示す右端の薄まり(scroll-fade-right)を消す
            const el = e.currentTarget;
            el.dataset.atEnd = String(el.scrollWidth - el.clientWidth - el.scrollLeft <= 4);
          }}
        >
          {[{ key: "all", label: "すべて" }, ...SETTINGS_CATEGORIES].map((c) => (
            <button
              key={c.key}
              className={settingsCategory === c.key ? "btn-pill px-2.5 py-1 text-xs" : "btn-pill-outline px-2.5 py-1 text-xs"}
              onClick={() => setSettingsCategory(c.key)}
              aria-pressed={settingsCategory === c.key}
            >
              <IconLabel text={c.label} />
            </button>
          ))}
        </div>
        {settingsQuery && (
          <p className="text-xs text-cream/50 tabular-nums">
            {matchedHeadings.length > 0
              ? `${matchedHeadings.length}件の設定が該当しました。`
              : "該当する設定がありません。別の言葉でお試しください。"}
          </p>
        )}
        {showSettingsIndex && (
          <div className="flex flex-wrap gap-1.5">
            {(settingsQuery || settingsCategory !== "all" ? matchedHeadings : settingsHeadings).map((h) => (
              <button
                key={h}
                className="btn-pill-outline px-2.5 py-1 text-[11px]"
                onClick={() => scrollToSetting(h)}
              >
                {h}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">時間割（タイムボックス）</h3>
        <p className="section-sub">
          本日の作業の「⏱ 時間割」で作業ごとに時間の枠を決めると、枠の始まりで自動的に計測を始め、終わりで音と通知で知らせます。
        </p>
        <button
          role="switch"
          aria-checked={timeboxAutoStop}
          data-toggle
          className={timeboxAutoStop ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
          onClick={() => setTimeboxAutoStopStr(timeboxAutoStop ? "false" : "true")}
        >
          枠の終わりで確認せずに止める: {timeboxAutoStop ? "ON" : "OFF"}
        </button>
        <p className="text-[11px] text-cream/55">OFFのときは「止める・5分延長・このまま続ける」を選べます。</p>
        {/* Claudeに時間割を組んでもらうときの頼み方(仕事用と家庭用で工程表を分けて使う人向け) */}
        <LifeContextSelect />
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">未計測時間の自動計測</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={provisionalEnabled}
            data-toggle
            className={provisionalEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setProvisionalEnabledStr(provisionalEnabled ? "false" : "true")}
          >
            未計測の自動計測: {provisionalEnabled ? "ON" : "OFF"}
          </button>
        </div>
        {provisionalEnabled && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
            <span>未計測が</span>
            <input
              type="number"
              min={0}
              value={thresholdMinutesStr}
              onChange={(e) => setThresholdMinutesStr(e.target.value)}
              className="w-14 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
            />
            <span>分以上続いたら、自動で仮計測を開始します</span>
            <button
              role="switch"
              aria-checked={provisionalNotifyEnabled}
              data-toggle
              className={provisionalNotifyEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
              onClick={() => setProvisionalNotifyEnabledStr(provisionalNotifyEnabled ? "false" : "true")}
            >
              仮計測の通知: {provisionalNotifyEnabled ? "ON" : "OFF"}
            </button>
          </div>
        )}

        {provisionalEnabled && (
          <div className="space-y-2 border-t border-cream/10 pt-3">
            <p className="text-xs text-cream/65">
              除外する時間帯（休憩など）。この時間帯は未計測の自動開始が始まらず、「さかのぼって開始/再開」でも対象に含まれません。
            </p>
            {breakRanges.map((r, i) => (
              <div key={i} className="space-y-1.5 rounded-lg border border-cream/10 p-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
                  <input
                    type="time"
                    value={r.start}
                    onChange={(e) => updateBreakRange(i, { start: e.target.value })}
                    className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                  />
                  <span>〜</span>
                  <input
                    type="time"
                    value={r.end}
                    onChange={(e) => updateBreakRange(i, { end: e.target.value })}
                    className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                  />
                  <button
                    role="switch"
                    aria-checked={r.forceStop}
                    data-toggle
                    className={r.forceStop ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                    onClick={() => updateBreakRange(i, { forceStop: !r.forceStop })}
                  >
                    強制ストップ: {r.forceStop ? "ON" : "OFF"}
                  </button>
                  <button className="ml-auto text-alert" onClick={() => removeBreakRange(i)} aria-label={`休憩 ${r.start}〜${r.end}を削除`}>
                    ✕
                  </button>
                </div>
                {r.forceStop && (
                  <div className="space-y-1">
                    <p className="text-[10px] text-cream/40">
                      この時間になると計測中の作業を自動で一時停止します。休憩時にやることをチェックリストとして表示できます（1行1項目）。
                    </p>
                    <textarea
                      value={checklistDraftFor(i, r)}
                      onChange={(e) => setChecklistDrafts((d) => ({ ...d, [i]: e.target.value }))}
                      onBlur={() => commitChecklistDraft(i)}
                      placeholder={"目薬をさす\n水を飲む"}
                      rows={2}
                      className="w-full rounded border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
                    />
                  </div>
                )}
              </div>
            ))}
            <button className="btn-pill-outline text-xs" onClick={addBreakRange}>
              + 時間帯を追加
            </button>
          </div>
        )}

        {provisionalEnabled && (
          <div className="space-y-2 border-t border-cream/10 pt-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
              <span>放置</span>
              <input
                type="number"
                min={0.5}
                step={0.5}
                value={provisionalIdleHoursStr}
                onChange={(e) => setProvisionalIdleHoursStr(e.target.value)}
                className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
              />
              <span>時間以上マウス/キーボード操作がなければ、未計測の計測を最後に操作していた時刻で自動的に打ち切ります</span>
            </div>
            <p className="text-[10px] text-cream/40">
              定時後・休日にPCを開いたまま放置しても、際限なく計測され続けないようにするための保険です。
            </p>
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">位置情報による移動検知</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={geoTrackingEnabled}
            data-toggle
            className={geoTrackingEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setGeoTrackingEnabledStr(geoTrackingEnabled ? "false" : "true")}
          >
            移動検知の自動計測: {geoTrackingEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-[10px] text-cream/40">
          ONにするとブラウザから位置情報の利用許可を求められます。ブラウザ/PWAの仕様上、この画面(タブ)を開いている間だけ動作します。アプリを閉じたり画面を消灯してバックグラウンドに回すと、特にiOSでは数十秒〜数分で位置情報の取得が止まり、移動を検知できなくなります。
        </p>
        {geoTrackingEnabled && (
          <div className="space-y-2 border-t border-cream/10 pt-3 text-xs text-cream/60">
            <div className="flex flex-wrap items-center gap-2">
              <span>直前の地点から</span>
              <input
                type="number"
                min={10}
                step={10}
                value={geoDistanceThresholdStr}
                onChange={(e) => setGeoDistanceThresholdStr(e.target.value)}
                className="w-20 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
              />
              <span>m以上動いたら、以下の名称で仮計測を自動開始します</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={geoCategory}
                onChange={(e) => setGeoCategory(e.target.value)}
                placeholder="区分（例: 移動）"
                className="w-32 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
              />
              <span>/</span>
              <input
                type="text"
                value={geoTaskName}
                onChange={(e) => setGeoTaskName(e.target.value)}
                placeholder="作業名（例: 移動）"
                className="w-32 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>その後</span>
              <input
                type="number"
                min={1}
                step={1}
                value={geoStillMinutesStr}
                onChange={(e) => setGeoStillMinutesStr(e.target.value)}
                className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
              />
              <span>分以上、位置情報の変化(移動)がなければ自動的に計測を終了します</span>
            </div>
            <p className="text-[10px] text-cream/40">
              自動開始された仮計測は「本日の作業」画面の仮計測カードから、通常の仮計測と同様に既存の作業へ割り当てたり、新しい作業として確定できます。他の作業を計測中・仮計測中は移動検知による自動開始は行われません。
            </p>
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">位置情報による地点到着検知（自動開始）</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={geoArrivalEnabled}
            data-toggle
            className={geoArrivalEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setGeoArrivalEnabledStr(geoArrivalEnabled ? "false" : "true")}
          >
            地点到着検知の自動開始: {geoArrivalEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-[10px] text-cream/40">
          客先など、あらかじめ座標を登録した地点に近づくと、紐づく作業を自動的に開始します（上の「移動検知」とは別の機能です）。ONにするとブラウザから位置情報の利用許可を求められます。ブラウザ/PWAの仕様上、この画面(タブ)を開いている間だけ動作し、バックグラウンドに回すと数十秒〜数分で位置情報の取得が止まります。既に他の作業を計測中の場合は自動で割り込まず、停止して開始するか確認します。
        </p>
        {geoArrivalEnabled && (
          <div className="space-y-2 border-t border-cream/10 pt-3">
            {(geoPlaces ?? []).length > 0 && (
              <div className="space-y-1.5">
                {(geoPlaces ?? []).map((p) => (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                      editingPlaceId === p.id ? "bg-cream/10 ring-1 ring-cream/40" : "bg-ink/50"
                    }`}
                  >
                    <span className="font-bold text-cream">{p.label}</span>
                    <span className="text-cream/60">
                      {p.category} / {p.name}
                    </span>
                    <span className="text-cream/40">半径{p.radiusMeters}m</span>
                    <span className="text-cream/30">
                      ({p.lat.toFixed(4)}, {p.lon.toFixed(4)})
                    </span>
                    <button
                      className="ml-auto text-cream/40 hover:text-cream"
                      onClick={() => startEditGeoPlace(p)}
                      aria-label={`${p.label}を編集`}
                    >
                      ✎
                    </button>
                    <button className="text-cream/40 hover:text-alert" onClick={() => removeGeoPlace(p.id)} aria-label={`${p.label}を削除`}>
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div
              className={`space-y-2 rounded-lg border p-3 text-xs text-cream/70 ${
                editingPlaceId ? "border-cream/40 bg-cream/5" : "border-cream/10"
              }`}
            >
              {editingPlaceId && (
                <p className="text-xs font-bold text-cream">✎ 地点を編集中（保存すると上の一覧に反映されます）</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newPlaceLabel}
                  onChange={(e) => setNewPlaceLabel(e.target.value)}
                  placeholder="地点名（例: A社本社）"
                  className="w-40 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <input
                  type="text"
                  value={newPlaceCategory}
                  onChange={(e) => setNewPlaceCategory(e.target.value)}
                  placeholder="区分"
                  className="w-32 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <span>/</span>
                <input
                  type="text"
                  value={newPlaceName}
                  onChange={(e) => setNewPlaceName(e.target.value)}
                  placeholder="作業名"
                  className="w-32 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span>半径</span>
                <input
                  type="number"
                  min={10}
                  step={10}
                  value={newPlaceRadius}
                  onChange={(e) => setNewPlaceRadius(e.target.value)}
                  className="w-20 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
                />
                <span>m以内で到着とみなす</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn-pill-outline text-xs" onClick={useCurrentLocationForNewPlace}>
                  📍 現在地を登録
                </button>
                <input
                  type="number"
                  value={newPlaceLat}
                  onChange={(e) => setNewPlaceLat(e.target.value)}
                  placeholder="緯度"
                  className="w-28 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <input
                  type="number"
                  value={newPlaceLon}
                  onChange={(e) => setNewPlaceLon(e.target.value)}
                  placeholder="経度"
                  className="w-28 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <button className="btn-pill text-xs" onClick={addGeoPlace}>
                  {editingPlaceId ? "地点を更新" : "地点を追加"}
                </button>
                {editingPlaceId && (
                  <button className="btn-pill-outline text-xs" onClick={resetGeoPlaceForm}>
                    編集をキャンセル
                  </button>
                )}
              </div>
              {geoPlaceStatus && <p className="text-[10px] text-cream/40">{geoPlaceStatus}</p>}
              <p className="text-[10px] text-cream/40">
                現地で「現在地を登録」を押すと緯度経度が自動で入ります。地点情報は端末内にのみ保存されます。
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">天気変化の通知（降水確率）</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={weatherNotifyEnabled}
            data-toggle
            className={weatherNotifyEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setWeatherNotifyEnabledStr(weatherNotifyEnabled ? "false" : "true")}
          >
            天気変化の通知: {weatherNotifyEnabled ? "ON" : "OFF"}
          </button>
        </div>
        {weatherNotifyEnabled && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={weatherLeadHoursStr}
              onChange={(e) => setWeatherLeadHoursStr(e.target.value)}
              className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
            />
            <span>時間以内に、降水確率が</span>
            <input
              type="number"
              min={0}
              max={100}
              value={weatherThresholdStr}
              onChange={(e) => setWeatherThresholdStr(e.target.value)}
              className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
            />
            <span>%以上になる見込みなら通知します</span>
          </div>
        )}
        <p className="text-[10px] text-cream/40">
          下に登録した地点それぞれについて、無料の気象データ(Open-Meteo)から時間ごとの降水確率を取得し、まだ閾値未満の状態から指定時間以内に閾値以上になる時刻が近づいたら通知します。アプリを開いている間に取得できた情報をもとに判定するため、アプリを閉じている/バックグラウンドの間は情報が更新されません（その時点で取得できていた予報が前提になります）。地点が1件も登録されていない場合は動作しません。
        </p>
        {weatherNotifyEnabled && (
          <div className="space-y-2 border-t border-cream/10 pt-3">
            {(weatherPlaces ?? []).length > 0 && (
              <div className="space-y-1.5">
                {(weatherPlaces ?? []).map((p) => (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs ${
                      editingWeatherPlaceId === p.id ? "bg-cream/10 ring-1 ring-cream/40" : "bg-ink/50"
                    }`}
                  >
                    <span className="font-bold text-cream">{p.label}</span>
                    <span className="text-cream/30">
                      ({p.lat.toFixed(4)}, {p.lon.toFixed(4)})
                    </span>
                    <button
                      className="ml-auto text-cream/40 hover:text-cream"
                      onClick={() => startEditWeatherPlace(p)}
                      aria-label={`${p.label}を編集`}
                    >
                      ✎
                    </button>
                    <button
                      className="text-cream/40 hover:text-alert"
                      onClick={() => removeWeatherPlace(p.id)}
                      aria-label={`${p.label}を削除`}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div
              className={`space-y-2 rounded-lg border p-3 text-xs text-cream/70 ${
                editingWeatherPlaceId ? "border-cream/40 bg-cream/5" : "border-cream/10"
              }`}
            >
              {editingWeatherPlaceId && (
                <p className="text-xs font-bold text-cream">✎ 地点を編集中（保存すると上の一覧に反映されます）</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newWeatherPlaceLabel}
                  onChange={(e) => setNewWeatherPlaceLabel(e.target.value)}
                  placeholder="地点名（例: 自宅）"
                  className="w-40 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn-pill-outline text-xs" onClick={useCurrentLocationForNewWeatherPlace}>
                  📍 現在地を登録
                </button>
                <input
                  type="number"
                  value={newWeatherPlaceLat}
                  onChange={(e) => setNewWeatherPlaceLat(e.target.value)}
                  placeholder="緯度"
                  className="w-28 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <input
                  type="number"
                  value={newWeatherPlaceLon}
                  onChange={(e) => setNewWeatherPlaceLon(e.target.value)}
                  placeholder="経度"
                  className="w-28 rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
                />
                <button className="btn-pill text-xs" onClick={addWeatherPlace}>
                  {editingWeatherPlaceId ? "地点を更新" : "地点を追加"}
                </button>
                {editingWeatherPlaceId && (
                  <button className="btn-pill-outline text-xs" onClick={resetWeatherPlaceForm}>
                    編集をキャンセル
                  </button>
                )}
              </div>
              {weatherPlaceStatus && <p className="text-[10px] text-cream/40">{weatherPlaceStatus}</p>}
              <p className="text-[10px] text-cream/40">
                現地で「現在地を登録」を押すと緯度経度が自動で入ります。地点情報は端末内にのみ保存されます（「地点到着検知」の登録地点とは別の一覧です）。
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">ホーム画面のクイック起動</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={quickStartEnabled}
            data-toggle
            className={quickStartEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setQuickStartEnabledStr(quickStartEnabled ? "false" : "true")}
          >
            クイック起動: {quickStartEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-[10px] text-cream/40">
          ホーム画面に追加したアプリのアイコンを長押しして出る「クイック起動①〜④」ショートカットから、お気に入り作業をワンタップで開始/終了できる機能です。OFFにすると、ショートカットを開いても何も起きなくなり、「本日の作業」画面のお気に入り欄からも割り当てボタンが消えます(割り当て自体は消えないので、再度ONにすれば元通りです)。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">音声での開始/終了</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={voiceEnabled}
            data-toggle
            className={voiceEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setVoiceEnabledStr(voiceEnabled ? "false" : "true")}
          >
            音声での操作: {voiceEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-[10px] text-cream/40">
          ONにすると「本日の作業」画面に🎤ボタンが出ます。タップして「掃除を開始」「終了」のように話しかけると、その内容に応じて作業を開始/終了/一時停止します。お気に入りやマスタに近い名前の作業があればそれを、無ければその場で新規の作業として開始します。ONにするとブラウザからマイクの利用許可を求められます。対応はブラウザによって異なり(主にChrome/Edge/Safari系)、Firefoxなどでは利用できません。
        </p>
        {voiceEnabled && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <button
                role="switch"
                aria-checked={handsFreeEnabled}
                data-toggle
                className={handsFreeEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                onClick={() => setHandsFreeEnabledStr(handsFreeEnabled ? "false" : "true")}
              >
                ハンズフリーモード: {handsFreeEnabled ? "ON" : "OFF"}
              </button>
            </div>
            <p className="text-[10px] text-cream/40">
              ONにすると🎧ボタンでの聞き取りが一度きりで終わらず、話しかけるたびに連続で操作できます。操作結果は画面に加えて音声でも読み上げるので、画面を見なくても「今何してる？」と聞けば状況を教えてくれます。読み上げ中はマイクを一時的に止めるので、自分の声を誤って拾うことはありません。
            </p>
          </>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">コスト換算（時給/単価）</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="text-xs text-cream/60">デフォルト単価</label>
          <input
            type="number"
            min={0}
            step={100}
            value={defaultHourlyRateStr}
            onChange={(e) => setDefaultHourlyRateStr(e.target.value)}
            placeholder="未設定"
            className="w-24 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-right text-cream"
          />
          <span className="text-xs text-cream/60">円/時間</span>
        </div>
        <p className="text-[10px] text-cream/40">
          設定すると、集計・週報/月報・案件などの画面に概算金額（作業時間×単価）が表示されます。未設定の区分・案件にはこのデフォルト単価が使われます。案件ごとの単価は「案件」タブから個別に設定できます。
        </p>
        <div className="space-y-2 border-t border-cream/10 pt-3">
          <p className="text-xs text-cream/65">区分別の単価（デフォルトより優先されます）</p>
          {Object.entries(categoryRates).map(([cat, amount]) => (
            <div key={cat} className="flex items-center gap-2 text-xs text-cream/70">
              <span className="flex-1 truncate">{cat}</span>
              <span className="tabular-nums">{amount.toLocaleString("ja-JP")}円/時間</span>
              <button className="text-alert" onClick={() => removeCategoryRate(cat)} aria-label={`${cat}を削除`}>
                ✕
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newRateCategory}
              onChange={(e) => setNewRateCategory(e.target.value)}
              placeholder="区分"
              className="w-28 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
            />
            <input
              type="number"
              min={0}
              step={100}
              value={newRateAmount}
              onChange={(e) => setNewRateAmount(e.target.value)}
              placeholder="円/時間"
              className="w-24 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-right text-xs text-cream"
            />
            <button className="btn-pill-outline text-xs" onClick={addCategoryRate}>
              + 追加
            </button>
          </div>
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">本日の作業の表示</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={emphasizeRunning}
            data-toggle
            className={emphasizeRunning ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setEmphasizeRunningStr(emphasizeRunning ? "false" : "true")}
          >
            計測中の作業を強調表示: {emphasizeRunning ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={shortcutsEnabled}
            data-toggle
            className={shortcutsEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShortcutsEnabledStr(shortcutsEnabled ? "false" : "true")}
          >
            キーボードショートカット: {shortcutsEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-xs text-cream/65">
          ONにすると、計測中の作業がある間は他の作業が薄く表示され、ボタンも操作できなくなります（仮計測中と同様の見せ方です）。
        </p>
        {shortcutsEnabled && (
          <p className="text-xs text-cream/65">
            キーボードショートカット（入力欄にフォーカスしていない時のみ有効）: <b className="text-cream">Space</b>
            = 計測中の作業を一時停止/一番上の一時停止中の作業を再開、<b className="text-cream">N</b> = 作業を追加、
            <b className="text-cream">T</b> = トラブル発生
          </p>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">作業の追加画面</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={addTaskStyle === "tabs" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setAddTaskStyle("tabs")}
          >
            タブで切り替え
          </button>
          <button
            className={addTaskStyle === "menu" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setAddTaskStyle("menu")}
          >
            メニューから選ぶ
          </button>
          <button
            className={addTaskStyle === "single" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setAddTaskStyle("single")}
          >
            1枚にまとめる
          </button>
        </div>
        <p className="text-xs text-cream/65">
          「本日の作業」の<b className="text-cream">＋ 作業を追加</b>を押したときに出る画面の作りを選びます。追加そのものの扱い（かかる時間の見込みを入れるか、同じ作業の残り想定時間の繰り越し、未計測との重なりの確認、自由入力したものを作業マスタへ登録）は、どれを選んでも変わりません。
        </p>
        <p className="text-xs text-cream/65">
          <b className="text-cream">タブで切り替え</b>=
          「登録済みの作業から選ぶ」「自由入力」をタブで行き来する従来の形です。
          <br />
          <b className="text-cream">メニューから選ぶ</b>=
          最初に「どこから追加しますか」と聞き、作業マスタ／お気に入り／自由入力のどれかを選んでから、その専用の画面に進みます。演出テーマの育成選手モードと同じ流れです。
          <br />
          <b className="text-cream">1枚にまとめる</b>=
          マスタの検索・一覧と、区分＋詳細作業名の直接入力を1つの画面に載せます。画面を切り替えずに済むぶん縦に長くなります。演出テーマの登山モードと同じ形です。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">本日タブのパネル表示</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={showStatusPanel}
            data-toggle
            className={showStatusPanel ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowStatusPanelStr(showStatusPanel ? "false" : "true")}
          >
            本日の作業状況: {showStatusPanel ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showAutoAllocate}
            data-toggle
            className={showAutoAllocate ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowAutoAllocateStr(showAutoAllocate ? "false" : "true")}
          >
            自動配分: {showAutoAllocate ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showSuggestedTask}
            data-toggle
            className={showSuggestedTask ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowSuggestedTaskStr(showSuggestedTask ? "false" : "true")}
          >
            そろそろこの作業では?: {showSuggestedTask ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showNextMovePick}
            data-toggle
            className={showNextMovePick ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowNextMovePickStr(showNextMovePick ? "false" : "true")}
          >
            今この一手: {showNextMovePick ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showDailyChallenge}
            data-toggle
            className={showDailyChallenge ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowDailyChallengeStr(showDailyChallenge ? "false" : "true")}
          >
            デイリーチャレンジ: {showDailyChallenge ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showTodayHint}
            data-toggle
            className={showTodayHint ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowTodayHintStr(showTodayHint ? "false" : "true")}
          >
            今日効く助言: {showTodayHint ? "ON" : "OFF"}
          </button>
        </div>
        {/* 説明が要るスイッチは1行ずつ、下に短い説明を出す */}
        <div className="space-y-2">
          <SettingSwitch
            on={autoFoldPanelsStr === "true"}
            onToggle={() => setAutoFoldPanelsStr(autoFoldPanelsStr === "true" ? "false" : "true")}
            label="使っていない表示を畳む"
            caption="30日以上触っていない表示を「しばらく使っていない表示」にまとめます"
          />
          <SettingSwitch
            on={showWeeklySummaryStr === "true"}
            onToggle={() => setShowWeeklySummaryStr(showWeeklySummaryStr === "true" ? "false" : "true")}
            label="今週のまとめ"
            caption="金〜日に今週、月曜に先週のまとめを本日の作業に出します"
          />
          <SettingSwitch
            on={showTaskClockStr === "true"}
            onToggle={() => setShowTaskClockStr(showTaskClockStr === "true" ? "false" : "true")}
            label="計測中の時計"
            caption="計測中のカードに、今の時刻と終わる見込みを描いたアナログ時計を出します"
          />
          <SettingSwitch
            on={dayPlanAtRiskStr === "true"}
            onToggle={() => setDayPlanAtRiskStr(dayPlanAtRiskStr === "true" ? "false" : "true")}
            label="段取りの「間に合わない見込み」"
            caption="「今日の段取り」に、期日に間に合わない見込みのToDo・案件の件数と一覧を出します"
          />
        </div>
        <p className="text-xs text-cream/65">
          OFFにしたパネルは本日タブに表示されなくなります（記録や設定自体は消えません。自動配分はモード自体を「オフ」にしても止められますが、ここでOFFにするとパネルごと非表示にできます）。「今日効く助言」は要注意リストの分析から今の時間帯に効くものを1件だけ出すもので、OFFにしても要注意リストタブでは今までどおり見られます。通知・振動・文字の大きさ・バックアップの催促は、それぞれ「通知」「文字サイズ・見やすさ」「自動バックアップ」の欄へ移しました。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">基本労働時間</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <input
            type="time"
            value={standardWorkStart}
            onChange={(e) => setStandardWorkStart(e.target.value)}
            className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
          />
          <span>〜</span>
          <input
            type="time"
            value={standardWorkEnd}
            onChange={(e) => setStandardWorkEnd(e.target.value)}
            className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
          />
        </div>
        <p className="text-xs text-cream/65">
          本日タブの「時間を足す」で、この時間帯のうちどの作業のセグメントにも含まれていない
          （未計測の）時間を目安として表示します。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">アクセントカラー</h3>
        <div className="flex flex-wrap gap-2">
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.key}
              onClick={() => setAccentRgb(p.rgb)}
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs ${
                accentRgb === p.rgb ? "border-cream bg-cream/10 text-cream" : "border-cream/20 text-cream/60"
              }`}
            >
              <span
                className="h-3 w-3 rounded-full"
                style={{ backgroundColor: `rgb(${p.rgb.split(" ").join(",")})` }}
              />
              {p.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-cream/65">
          警告・重要・強調表示に使う単色アクセントの色相を変更します（配色方針自体は単色のまま維持されます）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">アプリのアイコン</h3>
        <div role="radiogroup" aria-label="アプリのアイコン" className="grid max-w-md grid-cols-4 gap-2">
          {APP_ICON_OPTIONS.map((o) => {
            const on = appIcon === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`app-icon-${o.id}`}
                onClick={() => setAppIcon(o.id)}
                className={`flex min-w-0 flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] ${
                  on ? "border-cream bg-cream/10 text-cream" : "border-cream/20 text-cream/60"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={appIconPaths(o.id).icon192} alt="" width={56} height={56} className="h-12 w-12 rounded-xl sm:h-14 sm:w-14" />
                <span className="whitespace-nowrap leading-tight">{o.label}</span>
              </button>
            );
          })}
        </div>
        <p className="text-xs text-cream/65">
          ブラウザのタブのアイコンはすぐ変わります。ホーム画面に追加したアプリのアイコンは、端末やブラウザが設定を読み直した時に変わります（Androidでは数時間〜1日ほどかかることがあります。すぐ変えたい時はホーム画面から削除して追加し直してください）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">文字サイズ・見やすさ</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            className={fontScale === "sm" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setFontScale("sm")}
          >
            小
          </button>
          <button
            className={fontScale === "md" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setFontScale("md")}
          >
            標準
          </button>
          <button
            className={fontScale === "lg" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setFontScale("lg")}
          >
            大
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={highContrast}
            data-toggle
            className={highContrast ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setHighContrastStr(highContrast ? "false" : "true")}
          >
            ハイコントラスト: {highContrast ? "ON" : "OFF"}
          </button>
        </div>
        {/* 本日タブのパネル表示から移した、文字の大きさ(4段階) */}
        <div className="flex flex-wrap items-center gap-1 text-xs text-cream/60" data-testid="text-scale">
          文字の大きさ:
          {(
            [
              ["compact", "ぎっしり"],
              ["normal", "標準"],
              ["large", "大きめ"],
              ["xlarge", "特大"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={textScale === v ? "btn-pill px-3 py-1 text-xs" : "btn-pill-outline px-3 py-1 text-xs"} onClick={() => setTextScale(v)}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-cream/65">
          文字サイズはアプリ全体に反映されます。ハイコントラストは、薄い文字色・枠線をより濃く表示し、フォーカス時の輪郭も強調します。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">
          <IconLabel text="📆 カレンダーの週表示" />
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            className={weekViewMode === "fixedStart" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setWeekViewMode("fixedStart")}
          >
            指定した曜日から1週間
          </button>
          <button
            className={weekViewMode === "centered" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setWeekViewMode("centered")}
          >
            今日を中心に前後3日
          </button>
          <button
            className={weekViewMode === "todayForward" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setWeekViewMode("todayForward")}
          >
            今日から1週間先まで
          </button>
        </div>
        {weekViewMode === "fixedStart" && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            {WEEKDAY_JP.map((label, i) => (
              <button
                key={label}
                className={weekStartDayStr === String(i) ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                onClick={() => setWeekStartDayStr(String(i))}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-cream/65">
          案件・ToDoタブのカレンダー表示を「週」に切り替えた際に、1週間として表示する範囲を選べます。
        </p>
      </div>

      <div className="panel space-y-2 p-4">
        <h3 className="section-title font-display">
          <IconLabel text="🎭 演出テーマ" />
        </h3>
        {onOpenTab && (
          <button className="btn-pill-outline text-xs" onClick={() => onOpenTab("appearance")}>
            🎭 モード選択を開く
          </button>
        )}
        <p className="section-sub">
          モードの選択はタブ列の「モード選択」に移りました。アクセントカラー・文字サイズなど、モードに関わらない全体設定はこのまま設定タブに残っています。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">日・週・月の目標時間</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <span>日の目標</span>
          <input
            type="number"
            min={0}
            step={0.5}
            placeholder="未設定"
            value={dailyGoalHoursStr}
            onChange={(e) => setDailyGoalHoursStr(e.target.value)}
            className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
          />
          <span>時間</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <span>週の目標</span>
          <input
            type="number"
            min={0}
            step={0.5}
            placeholder="未設定"
            value={weeklyGoalHoursStr}
            onChange={(e) => setWeeklyGoalHoursStr(e.target.value)}
            className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
          />
          <span>時間</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <span>月の目標</span>
          <input
            type="number"
            min={0}
            step={0.5}
            placeholder="未設定"
            value={monthlyGoalHoursStr}
            onChange={(e) => setMonthlyGoalHoursStr(e.target.value)}
            className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
          />
          <span>時間</span>
        </div>
        <p className="text-xs text-cream/65">
          日報・週報・月報に達成率を表示します。空欄のままなら目標表示は行いません。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">朝の自動ダイジェスト通知</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={morningDigestEnabled}
            data-toggle
            className={morningDigestEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setMorningDigestEnabledStr(morningDigestEnabled ? "false" : "true")}
          >
            朝のダイジェスト通知: {morningDigestEnabled ? "ON" : "OFF"}
          </button>
          {morningDigestEnabled && (
            <>
              <span className="text-xs text-cream/60">時刻</span>
              <input
                type="time"
                value={morningDigestTime}
                onChange={(e) => setMorningDigestTime(e.target.value)}
                className="rounded border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
              />
            </>
          )}
        </div>
        <p className="text-xs text-cream/65">
          指定した時刻になったら、本日の予定件数と、ToDo・案件の期限切れ/本日期限の件数をまとめて通知します（1日1回、アプリを開いている時に判定します）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">1日の終わりの自動サマリー通知</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={dailySummaryEnabled}
            data-toggle
            className={dailySummaryEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setDailySummaryEnabledStr(dailySummaryEnabled ? "false" : "true")}
          >
            自動サマリー通知: {dailySummaryEnabled ? "ON" : "OFF"}
          </button>
          {dailySummaryEnabled && (
            <>
              <span className="text-xs text-cream/60">時刻</span>
              <input
                type="time"
                value={dailySummaryTime}
                onChange={(e) => setDailySummaryTime(e.target.value)}
                className="rounded border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
              />
            </>
          )}
        </div>
        <p className="text-xs text-cream/65">
          指定した時刻になったら、その日の合計作業時間（と体調を記録していればその内容）を通知します（1日1回）。
        </p>
        <div className="border-t border-cream/10 pt-3">
          <button
            role="switch"
            aria-checked={monthlySummaryEnabled}
            data-toggle
            className={monthlySummaryEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setMonthlySummaryEnabledStr(monthlySummaryEnabled ? "false" : "true")}
          >
            月次ダイジェスト通知: {monthlySummaryEnabled ? "ON" : "OFF"}
          </button>
          <p className="mt-2 text-xs text-cream/65">
            月が変わって初めてアプリを開いたタイミングで、先月の合計作業時間と最も時間を使った区分を通知します（月1回）。
          </p>
        </div>
        {/* 本日タブのパネル表示から移した、通知・振動のスイッチ */}
        <div className="space-y-2 border-t border-cream/10 pt-3" data-testid="notify-misc">
          <SettingSwitch
            on={runningNotificationStr === "true"}
            onToggle={() => setRunningNotificationStr(runningNotificationStr === "true" ? "false" : "true")}
            label="計測中を通知に出す"
            caption="アプリを閉じている間、計測中の作業を通知に出します。Androidでは通知から一時停止・完了できます(通知の許可が必要)"
          />
          <SettingSwitch
            on={patternSuggestNotifyEnabled}
            onToggle={() => setPatternSuggestNotifyEnabledStr(patternSuggestNotifyEnabled ? "false" : "true")}
            label="パターン学習型の声かけ通知"
            caption="「そろそろこの作業では?」の提案が出た最初のタイミングで、通知も送ります(同じ提案は1日1回まで)"
          />
          <SettingSwitch
            on={hapticsStr === "true"}
            onToggle={() => setHapticsStr(hapticsStr === "true" ? "false" : "true")}
            label="操作時の振動"
            caption="計測の開始・完了の時に、端末を軽く振動させます(対応する端末のみ)"
          />
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">使用頻度の低い作業マスタの検出基準</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <span>最終実績から</span>
          <input
            type="number"
            min={1}
            value={staleMasterDaysStr}
            onChange={(e) => setStaleMasterDaysStr(e.target.value)}
            className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
          />
          <span>日以上経過した作業マスタを、作業マスタタブでアーカイブ候補として表示します</span>
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">体調の記録</h3>
        <div className="flex flex-wrap gap-2">
          <button
            className={conditionEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setConditionEnabledStr("true")}
          >
            ON
          </button>
          <button
            className={!conditionEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setConditionEnabledStr("false")}
          >
            OFF
          </button>
        </div>
        <p className="text-xs text-cream/65">
          {conditionEnabled
            ? "本日タブに「今の体調」欄を表示し、いつでも記録できます。"
            : "本日タブの「今の体調」欄を非表示にします（既に記録済みのデータは残ります）。"}
        </p>
        <div className="space-y-2 border-t border-cream/10 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={conditionIconStyle === "custom" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
              onClick={() => setConditionIconStyle("custom")}
            >
              オリジナルアイコン
            </button>
            <button
              className={conditionIconStyle === "emoji" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
              onClick={() => setConditionIconStyle("emoji")}
            >
              絵文字
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {CONDITION_LEVELS.map((c) => (
              <ConditionGlyph key={c.level} level={c.level} size={24} />
            ))}
          </div>
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">タブの並べ方</h3>
        <label className="flex items-center gap-2 text-sm text-cream/85">
          <input
            type="checkbox"
            checked={groupTabsStr === "true"}
            onChange={() => setGroupTabsStr(groupTabsStr === "true" ? "false" : "true")}
            className="h-4 w-4 rounded border-cream/30 bg-ink accent-cream"
          />
          タブを分類ごとにまとめる
        </label>
        <p className="text-xs text-cream/65">
          ONにすると、上の段に「今日・計画・振り返り・記録・マスタ・設定」の分類だけを並べ、選んだ分類のタブを下の段に出します。タブが10個以下のモード(禅・Claudeなど)では、もともと少ないので1列のままです。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">各タブのボタン表示</h3>
        <div className="flex flex-wrap gap-2">
          <button
            className={!simpleButtons ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setSimpleButtonsStr("false")}
          >
            通常表示
          </button>
          <button
            className={simpleButtons ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setSimpleButtonsStr("true")}
          >
            簡易表示（アイコンのみ）
          </button>
        </div>
        <p className="text-xs text-cream/65">
          {simpleButtons
            ? "本日の作業(トラブル発生・作業を追加・明日の下書き・終業の振り返り・音声で操作)、ToDo・作業マスタ・曜日別テンプレート・マンダラチャート・実績編集の「+ 追加」系ボタンをアイコンのみで表示します。"
            : "本日の作業(トラブル発生・作業を追加・明日の下書き・終業の振り返り・音声で操作)、ToDo・作業マスタ・曜日別テンプレート・マンダラチャート・実績編集の「+ 追加」系ボタンを文字付きで表示します。"}
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">下部固定タブバー</h3>
        <div className="flex flex-wrap gap-2">
          <button
            className={tabBarStyle === "pill" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarStyle("pill")}
          >
            パネル（従来）
          </button>
          <button
            className={tabBarStyle === "segment" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarStyle("segment")}
          >
            セグメント（スライド式）
          </button>
          <button
            className={tabBarStyle === "icon" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarStyle("icon")}
          >
            アイコン（ネイティブ風）
          </button>
          <button
            className={tabBarStyle === "stamp" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarStyle("stamp")}
          >
            スタンプ
          </button>
        </div>
        <p className="text-xs text-cream/65">
          「本日の作業」画面下部の実行中/予定/完了/ボードタブ（ToDoの下部表示をONにした場合はそちらも）の見た目を切り替えます。
        </p>
        <div className="flex flex-wrap gap-2 border-t border-cream/10 pt-3">
          <button
            role="switch"
            aria-checked={tabBarProgressStrip}
            data-toggle
            className={tabBarProgressStrip ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarProgressStripStr(tabBarProgressStrip ? "false" : "true")}
          >
            進捗ストリップを表示: {tabBarProgressStrip ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={tabBarAdaptiveEmphasis}
            data-toggle
            className={tabBarAdaptiveEmphasis ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTabBarAdaptiveEmphasisStr(tabBarAdaptiveEmphasis ? "false" : "true")}
          >
            実行中タブを強調: {tabBarAdaptiveEmphasis ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={todoBottomViewBar}
            data-toggle
            className={todoBottomViewBar ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTodoBottomViewBarStr(todoBottomViewBar ? "false" : "true")}
          >
            ToDoタブも下部固定表示にする: {todoBottomViewBar ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={quickStampButton}
            data-toggle
            className={quickStampButton ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setQuickStampButtonStr(quickStampButton ? "false" : "true")}
          >
            📍打刻ボタンを表示: {quickStampButton ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-xs text-cream/65">
          進捗ストリップは、本日の作業の実行中/予定/完了の内訳をバー上部に帯で表示します。実行中タブの強調は、実際に計測中の作業がある間だけ「実行中」タブを一回り大きく表示します。ToDoタブの下部固定表示をONにすると、マイデイ/重要/期限日/期限切れの4つが上部の一覧から下部のタブバーに移動します（カスタムリストや検索・絞り込みは引き続き上部に表示されます）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">本日の育成度表示</h3>
        <div className="flex flex-wrap gap-2">
          <button
            role="switch"
            aria-checked={growthStageEnabled}
            data-toggle
            className={growthStageEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setGrowthStageEnabledStr(growthStageEnabled ? "false" : "true")}
          >
            育成度表示: {growthStageEnabled ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-xs text-cream/65">
          演出テーマ選択時、「本日の作業リスト」の見出し横に、本日の作業時間に応じた育成度バッジ（例: ロボトミー風の「完全収容」、ぼくのなつやすみ風の「大輪」など）を表示します。OFFにすると、このバッジだけ非表示になります（他の演出は変わりません）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">実績編集で名称・区分を変更した時の挙動</h3>
        <div className="flex flex-wrap gap-2">
          <button
            className={masterEditModeStr === "relink" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setMasterEditModeStr("relink")}
          >
            別のマスタに繋ぎ変える
          </button>
          <button
            className={masterEditModeStr === "rename" ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setMasterEditModeStr("rename")}
          >
            マスタ自体もリネームする
          </button>
        </div>
        <p className="text-xs text-cream/65">
          {masterEditModeStr === "rename"
            ? "この実績が紐づく作業マスタの名称・区分もそのまま書き換えます。同じマスタに紐づく他の日の実績の表示も一緒に変わります。"
            : "新しい名称・区分の作業マスタが既にあればそこに繋ぎ変え、なければ新規作成して繋ぎ変えます。元のマスタや、それに紐づく他の実績には影響しません。"}
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">ToDoの対応状況の選択肢</h3>
        <TagPriorityEditor presets={tagPresets} onAdd={addTagPreset} onRemove={removeTagPreset} onMove={moveTagPreset} />
        <p className="text-xs text-cream/65">
          ToDoの「対応状況」ドロップダウン・かんばんの列に出てくる選択肢です。ここでの増減とは別に、ToDo登録・編集時は自由入力（「＋
          新しい対応状況...」）も引き続きできます。
        </p>
        <p className="text-xs text-cream/65">
          並び順は<b className="text-cream/80">優先度</b>でもあります（上ほど高い）。サブタスク・案件の段階を持つ親タスク／案件は、対応状況を自分では設定できず、配下の未完了のサブタスク・段階の中で最も優先度の高いものが自動的に反映されます（配下が無ければこれまでどおり自分で設定します）。
        </p>

        <div className="border-t border-cream/10 pt-3">
          <h4 className="mb-2 text-xs font-bold text-cream/70">自動重要化のトリガー</h4>
          <div className="flex flex-wrap gap-2">
            <button
              className={!autoImportantTag ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
              onClick={() => setAutoImportantTag("")}
            >
              なし
            </button>
            {tagPresets.map((t) => (
              <button
                key={t}
                className={autoImportantTag === t ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                onClick={() => setAutoImportantTag(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-cream/65">
            {autoImportantTag
              ? `ToDoのタスク登録・編集時に対応状況「${autoImportantTag}」を選ぶと、自動的に★重要にします（対応状況を外しても重要フラグは自動では解除しません）。`
              : "自動重要化は無効です。対応状況を選んでも★重要は自動では変わりません。"}
          </p>
        </div>

        <div className="border-t border-cream/10 pt-3">
          <h4 className="mb-2 text-xs font-bold text-cream/70">相手の返事待ちとみなす対応状況</h4>
          <div className="flex flex-wrap gap-2">
            {tagPresets.map((t) => {
              const on = waitingTags.includes(t);
              return (
                <button
                  key={t}
                  className={on ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                  onClick={() => setWaitingTagsJson(JSON.stringify(on ? waitingTags.filter((w) => w !== t) : [...waitingTags, t]))}
                >
                  {on ? "⏳ " : ""}
                  {t}
                </button>
              );
            })}
          </div>
          <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-cream/70">
            催促の目安:
            <input
              type="number"
              min={1}
              value={waitingNudgeDaysStr}
              onChange={(e) => setWaitingNudgeDaysStr(e.target.value)}
              className="w-16 rounded-lg border border-cream/20 bg-ink px-2 py-1 text-sm text-cream"
              aria-label="催促の目安の日数"
            />
            日目から
          </label>
          <p className="mt-2 text-xs text-cream/65">
            選んだ対応状況のToDo・案件・段階には「客先確認中 5日目」のように、その状況になってから何日目かを出し、目安の日数を過ぎたら催促の目安として強調します。ToDoの「⏳ 返事待ち」で一覧にでき、日報・週報にも載ります。
          </p>
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">ToDoの期日リマインダー</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button
            role="switch"
            aria-checked={todoReminderEnabled}
            data-toggle
            className={todoReminderEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setTodoReminderEnabledStr(todoReminderEnabled ? "false" : "true")}
          >
            期日リマインダー: {todoReminderEnabled ? "ON" : "OFF"}
          </button>
        </div>
        {todoReminderEnabled && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
            <span>期日の</span>
            <input
              type="number"
              min={0}
              step={1}
              value={todoReminderDaysBefore}
              onChange={(e) => setTodoReminderDaysBefore(e.target.value)}
              className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
            />
            <span>日前から（期限切れは常に）、タブに関わらずポップアップで知らせます。</span>
          </div>
        )}
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">ToDoの分類の選択肢</h3>
        <PresetListEditor presets={categoryPresets} onAdd={addCategoryPreset} onRemove={removeCategoryPreset} placeholder="分類名" />
        <p className="text-xs text-cream/65">
          分類には既定値はありません。ここで登録したものだけがドロップダウン・かんばんの列に出てきます（自由入力でタスクに設定はできますが、ここで登録するまで選択肢やかんばんの列にはなりません）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">トラブル対応の部署・項目候補</h3>
        <PresetListEditor
          presets={troubleDetailOptions}
          onAdd={addTroubleDetailOption}
          onRemove={removeTroubleDetailOption}
          placeholder="部署名・項目名"
        />
        <p className="text-xs text-cream/65">
          トラブル対応の詳細作業名を編集する際に、クイック入力ボタンとして出てくる候補です。あくまで参考の候補であり、詳細作業名欄には常に自由入力できます。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">完了済みのサブタスク・段階の表示</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={showCompletedSubtasks}
            data-toggle
            className={showCompletedSubtasks ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowCompletedSubtasksStr(showCompletedSubtasks ? "false" : "true")}
          >
            ToDoの完了済みサブタスクを表示: {showCompletedSubtasks ? "ON" : "OFF"}
          </button>
          <button
            role="switch"
            aria-checked={showCompletedStages}
            data-toggle
            className={showCompletedStages ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setShowCompletedStagesStr(showCompletedStages ? "false" : "true")}
          >
            案件の完了済み段階を表示: {showCompletedStages ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-xs text-cream/65">
          OFFにすると、親タスク・案件の下に並ぶ完了済みのサブタスク・段階を一覧から隠します（データ自体は消えません。進捗率・件数の集計には引き続き含まれます）。段階のほうは<b>案件タブの一覧の上にも同じ切替ボタン</b>があり、どちらで切り替えても状態は共通です。
        </p>
        <p className="text-xs text-cream/65">
          案件の完了済み段階には、チェックマークの代わりに<b>実際に完了した順番</b>が丸数字で入り、右側に完了日が付きます（丸や日付を長押し／マウスを重ねると完了日時が出ます）。リスト上の並びと実際に片付けた順番は食い違うことがあるため、前の段階を追い越して完了した段階は丸に赤い輪を付けて区別しています。完了した時刻が残っていない段階（この表示より前に完了させた古い段階など）は、順番を推測せずこれまで通りチェックマークのままにします。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">モード選択メニュー</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            role="switch"
            aria-checked={powerproMenu}
            data-toggle
            className={powerproMenu ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setPowerproMenuStr(powerproMenu ? "false" : "true")}
          >
            メニューから入る: {powerproMenu ? "ON" : "OFF"}
          </button>
        </div>
        <p className="text-xs text-cream/65">
          ONにすると、家庭用ゲームのモード選択画面のような<b>メニュー</b>が最初に出ます。タブが4列のタイルで並び、1回押すと下の帯に説明が出て、もう1回押すとその画面に入ります。入った先の左上の「◀ メニュー」で戻れます。タイルの下に出る件数（本日の消化、期限切れのToDo、期日超過の案件など）はすべて実際の数え上げです。OFFにすると、これまで通りタブを直接切り替える形になります。
        </p>
        <p className="text-xs text-cream/65">
          メニューが出るのは<b className="text-cream">
            育成選手・ロボトミー風・VA-11 HALL-A風・ペルソナ5風・端末風・冒険者・図書館・流行り神風・登山・ぼくのなつやすみ風
          </b>
          の10モードです。並ぶタイルと件数はどのモードでも同じで、モードごとに変わるのはタイルの輪郭と質感（角丸／名刺／傾き／計器の画面、照りの有無）、上段と側帯に出る数字の呼び名、進行状況の言い回しだけです。演出テーマの文言をOFFにしている場合は、形と色はそのままに呼び名だけ元に戻ります。
        </p>
        <p className="text-xs text-cream/65">
          Claudeモード・禅モード・ハブモードには出ません。この3つはタブを絞り込むことそのものが狙いのモードで、「どのタブへ行くか選ぶ」入口を挟むと逆向きになるためです。演出テーマがOFFのとき（通常のモード）にも出ません。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">タブごとのCSVインポート/エクスポート/テンプレート表示</h3>
        <div className="flex flex-wrap items-center gap-2">
          {csvToolSettings.map(({ label, valueStr, setValueStr }) => {
            const visible = valueStr === "true";
            return (
              <button
                key={label}
                className={visible ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
                onClick={() => setValueStr(visible ? "false" : "true")}
              >
                {label}: {visible ? "表示" : "非表示"}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-cream/65">
          普段使わないCSVテンプレート・エクスポート・インポート（ToDoの「ガイド貼り付けインポート」を含む）のボタンをタブごとに隠せます。OFFにしても機能自体やデータには一切影響せず、ボタンが一覧の上から消えるだけです（いつでもONに戻せます）。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">週報・月報の「定時以降の業務」判定基準</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <span>定時（終業時刻）</span>
          <input
            type="time"
            value={afterHoursCutoff}
            onChange={(e) => setAfterHoursCutoff(e.target.value)}
            className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
          />
        </div>
        <p className="text-xs text-cream/65">
          週報・月報で、この時刻より後にかかった実績時間を「定時以降の業務」として集計します（所定労働時間による概算残業とは別の、実際の時刻ベースの集計です）。
        </p>
        <div className="space-y-2 border-t border-cream/10 pt-3">
          <button
            role="switch"
            aria-checked={weeklyAfterHoursNotifyEnabled}
            data-toggle
            className={weeklyAfterHoursNotifyEnabled ? "btn-pill text-xs" : "btn-pill-outline text-xs"}
            onClick={() => setWeeklyAfterHoursNotifyEnabledStr(weeklyAfterHoursNotifyEnabled ? "false" : "true")}
          >
            週次の基準超え通知: {weeklyAfterHoursNotifyEnabled ? "ON" : "OFF"}
          </button>
          {weeklyAfterHoursNotifyEnabled && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
              <span>今週の定時以降の業務が</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={weeklyAfterHoursThresholdStr}
                onChange={(e) => setWeeklyAfterHoursThresholdStr(e.target.value)}
                className="w-16 rounded border border-cream/20 bg-ink px-2 py-1 text-center text-cream"
              />
              <span>時間を超えたら通知します（週1回）</span>
            </div>
          )}
        </div>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">全データのバックアップ・復元</h3>
        <div className="flex flex-wrap gap-2">
          <button className="btn-pill-outline text-sm" onClick={downloadBackup}>
            バックアップをダウンロード
          </button>
          <button
            className="btn-pill-outline text-sm"
            onClick={shareBackup}
            title="AirDrop/近くのデバイス等、OSの共有機能でそのまま他の端末に渡せます"
          >
            📤 他の端末に共有
          </button>
          <button className="btn-pill-outline text-sm" onClick={() => restoreInputRef.current?.click()}>
            バックアップから復元
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) restoreBackup(file);
              e.target.value = "";
            }}
          />
        </div>
        {backupStatus && <p className="text-xs text-cream/65">{backupStatus}</p>}
        {storageInfo && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-cream/65">
            <span>
              保存: {storageInfo.persisted === null ? "状態不明" : storageInfo.persisted ? "消されにくい設定済み" : "容量不足の時にブラウザが消すことがあります"}
              {storageInfo.usage !== null && (
                <>
                  {" ・ 使用量 "}
                  <span className="num">{formatBytes(storageInfo.usage)}</span>
                  {storageInfo.quota ? (
                    <>
                      {" / "}
                      <span className="num">{formatBytes(storageInfo.quota)}</span>
                    </>
                  ) : null}
                </>
              )}
            </span>
            {storageInfo.persisted === false && typeof navigator !== "undefined" && !!navigator.storage?.persist && (
              <button className="btn-pill-outline px-3 py-1 text-xs" onClick={requestPersist}>
                保存を消されにくくする
              </button>
            )}
          </div>
        )}
        <p className="text-xs text-cream/65">
          このアプリのデータは端末のブラウザ内にのみ保存されています。定期的にバックアップをダウンロードしておくと、機種変更やブラウザデータ消去の際に復元できます。復元は、バックアップファイルに入っている種類のデータを置き換えます（「古いデータの書き出しと削除」で書き出したファイルを選んだ場合は、今のデータに足し戻します）。「他の端末に共有」は、クラウドを経由せずOSの共有機能(AirDrop/近くのデバイス等)でその場だけ他の自分の端末にファイルを渡したい場合にお使いください。渡した端末側では「バックアップから復元」で取り込めます。
        </p>
      </div>

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">自動バックアップ</h3>
        {autoBackupSupported ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-pill-outline text-sm" onClick={chooseAutoBackup}>
                {autoBackupFolder ? "保存先を選び直す" : "保存先フォルダを選ぶ"}
              </button>
              {autoBackupFolder && (
                <>
                  <button className="btn-pill-outline text-sm" onClick={runAutoBackupNow}>
                    今すぐ書き出す
                  </button>
                  <button className="text-xs text-cream/60 hover:text-cream" onClick={disableAutoBackup}>
                    自動バックアップをやめる
                  </button>
                </>
              )}
            </div>
            {autoBackupFolder && (
              <p className="text-xs text-cream/65">
                保存先: <span className="text-cream">{autoBackupFolder}</span>
              </p>
            )}
            {autoBackupStatus && <p className="text-xs text-cream/65">{autoBackupStatus}</p>}
            <p className="text-xs text-cream/65">
              保存先を指定しておくと、アプリを開いた日に1回だけ、そのフォルダへ自動で書き出します。同じ日は上書きされ、14世代より古いファイルは消えます。保存先にiCloud
              Drive・OneDrive・Dropbox等の同期フォルダを選べば、そのまま他の端末からも取り出せます（読み込みは「バックアップから復元」から行ってください）。
            </p>
          </>
        ) : (
          <p className="text-xs text-cream/65">
            この端末・ブラウザは保存先フォルダの指定に対応していません（iPhone/iPadのSafariや多くのスマートフォンが該当します）。お手数ですが、上の「バックアップをダウンロード」を定期的にお使いください。
          </p>
        )}
        {staleBackupDays !== null && staleBackupDays >= 7 && (
          <p className="text-xs text-alert">
            最後にバックアップしてから{staleBackupDays}日経っています。
          </p>
        )}
        {staleBackupDays === null && (
          <p className="text-xs text-alert">この端末ではまだ一度もバックアップしていません。</p>
        )}
        <div className="border-t border-cream/10 pt-3">
          <SettingSwitch
            on={showBackupNudge}
            onToggle={() => setShowBackupNudgeStr(showBackupNudge ? "false" : "true")}
            label="バックアップの催促"
            caption="長く書き出していない時に本日タブで報せます。OFFでも、このタブからいつでも書き出せます"
          />
        </div>
      </div>

      <AutoExportPanel />

      <div className="panel space-y-3 p-4">
        <h3 className="section-title font-display">古いデータの書き出しと削除</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-cream/60">
          <input
            type="month"
            value={archiveBeforeMonth}
            onChange={(e) => {
              setArchiveBeforeMonth(e.target.value);
              setArchiveExported(null);
              setArchiveStatus("");
            }}
            className="rounded border border-cream/20 bg-ink px-2 py-1 text-cream"
          />
          <span>より前の実績・作業が対象</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-pill-outline text-sm" onClick={exportArchive}>
            古いデータをダウンロード
          </button>
          <button
            className="btn-pill-outline text-sm disabled:opacity-30"
            onClick={deleteArchive}
            disabled={!archiveExported}
          >
            ダウンロード済みデータを削除
          </button>
        </div>
        {archiveStatus && <p className="text-xs text-cream/65">{archiveStatus}</p>}
        <p className="text-xs text-cream/65">
          データが増えすぎて動作が重くなってきた場合などに使います。まずダウンロードしてバックアップし、内容を確認してから削除を実行してください（削除ボタンは同じ期間でダウンロードするまで押せません。削除されるのはダウンロードしたファイルに入っている分だけです）。作業マスタや案件、ToDoは削除されません。削除した分を戻したいときは、上の「バックアップから復元」で書き出したファイルを選んでください。
        </p>
      </div>

      <TrashPanel />
    </div>
  );
}

const TRASH_KIND_LABELS: Record<TrashKind, string> = {
  todo: "ToDo",
  project: "案件",
  record: "実績",
  dailyTask: "作業",
  master: "作業マスタ",
  memoNote: "付箋",
  memoBoard: "メモボード",
  other: "その他",
};
const DAY_MS = 24 * 60 * 60 * 1000;

// ゴミ箱: 消したものを7日間とっておき、ここから戻す(設定パネルの直接の子として並ぶよう、外側は.panel)
function TrashPanel() {
  const items = useLiveQuery(() => db.trash.orderBy("deletedAt").reverse().toArray(), []);
  const now = Date.now();

  async function restore(item: TrashItem) {
    const r = await restoreFromTrash(item.id);
    if (!r) {
      showUndoToast("もうゴミ箱にありません");
      return;
    }
    if (r.restored === 0) showUndoToast(`同じものが既にあったため、「${item.label}」は何も戻しませんでした`);
    else if (r.skipped > 0) showUndoToast(`戻しました（同じものが既にあった${r.skipped}件はそのまま）`);
    else showUndoToast(`「${item.label}」を戻しました`);
  }

  // 1件だけ消すのは確認なしで消し、知らせの「元に戻す」でゴミ箱に戻せるようにする
  async function remove(item: TrashItem) {
    await deleteFromTrash(item.id);
    showUndoToast(`「${item.label}」を完全に消しました`, async () => {
      if (!(await db.trash.get(item.id))) await db.trash.add(item);
    });
  }

  async function emptyAll() {
    const list = items ?? [];
    if (list.length === 0) return;
    if (
      !(await confirmDialog({
        title: "ゴミ箱を空にしますか？",
        body: `ゴミ箱の${list.length}件を完全に消します。元に戻せません。`,
        okLabel: "完全に消す",
        danger: true,
      }))
    )
      return;
    // 確認のあとに入ったものは消さない
    await db.trash.bulkDelete(list.map((i) => i.id));
    showUndoToast("ゴミ箱を空にしました");
  }

  return (
    <div className="panel space-y-3 p-4" data-testid="trash-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="section-title font-display">ゴミ箱</h3>
        {(items?.length ?? 0) > 0 && (
          <button className="btn-pill-outline px-3 py-1 text-xs" onClick={() => void emptyAll()}>
            ゴミ箱を空にする
          </button>
        )}
      </div>
      {items && items.length === 0 ? (
        <div className="empty-state">
          <p>ゴミ箱は空です。消したToDo・案件・メモはここに{TRASH_KEEP_DAYS}日間残ります。</p>
        </div>
      ) : (
        <ul className="list-rows">
          {(items ?? []).map((item) => {
            const ago = Math.max(0, Math.floor((now - item.deletedAt) / DAY_MS));
            const left = Math.max(1, Math.ceil((item.deletedAt + TRASH_KEEP_DAYS * DAY_MS - now) / DAY_MS));
            return (
              <li key={item.id} className="list-row flex-wrap justify-between gap-2 py-2" data-testid="trash-item">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="chip">{TRASH_KIND_LABELS[item.kind] ?? "その他"}</span>
                    <span className="break-all text-sm text-cream">{item.label}</span>
                  </div>
                  <p className="caption mt-0.5">
                    <span className="num">{ago === 0 ? "今日" : `${ago}日前に`}</span>削除・あと<span className="num">{left}</span>日で消えます
                    {item.kind === "project" && "（ToDoとのつながりは戻りません）"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <button className="btn-pill px-3 py-1 text-xs" onClick={() => void restore(item)}>
                    戻す
                  </button>
                  <button
                    className="btn-pill-outline px-3 py-1 text-xs text-alert"
                    onClick={() => void remove(item)}
                    aria-label={`「${item.label}」を完全に消す`}
                  >
                    完全に消す
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-cream/65">
        消したToDo・案件・メモボードは{TRASH_KEEP_DAYS}日間ここに残り、「戻す」で元の場所に戻せます。{TRASH_KEEP_DAYS}日を過ぎると自動で消えます。戻す時、同じものが既にある場合はそちらを残します。
      </p>
    </div>
  );
}

// チップ形式の選択肢リストを増減編集する小さな汎用エディタ（対応状況・分類の両方で使う）
// ToDoの対応状況専用の編集リスト。増減はPresetListEditorと同じだが、並び順そのものが
// 優先度(サブタスク・段階から親への自動反映)を兼ねるため、↑↓で並び替えられるようにしてある
function TagPriorityEditor({
  presets,
  onAdd,
  onRemove,
  onMove,
}: {
  presets: string[];
  onAdd: (value: string) => void;
  onRemove: (value: string) => void;
  onMove: (value: string, direction: -1 | 1) => void;
}) {
  const [newValue, setNewValue] = useState("");

  function add() {
    const v = newValue.trim();
    if (!v) return;
    onAdd(v);
    setNewValue("");
  }

  return (
    <div className="space-y-2">
      {presets.length === 0 ? (
        <p className="text-xs text-cream/40">まだ何も登録されていません。</p>
      ) : (
        <ol className="space-y-1">
          {presets.map((p, i) => (
            <li
              key={p}
              className="flex items-center gap-2 rounded-lg border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream"
            >
              <span className="w-5 shrink-0 text-right text-cream/40 tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate">{p}</span>
              <button
                onClick={() => onMove(p, -1)}
                disabled={i === 0}
                aria-label={`${p}の優先度を上げる`}
                className="text-cream/50 hover:text-cream disabled:pointer-events-none disabled:opacity-20"
              >
                ▲
              </button>
              <button
                onClick={() => onMove(p, 1)}
                disabled={i === presets.length - 1}
                aria-label={`${p}の優先度を下げる`}
                className="text-cream/50 hover:text-cream disabled:pointer-events-none disabled:opacity-20"
              >
                ▼
              </button>
              <button onClick={() => onRemove(p)} aria-label={`${p}を削除`} className="text-cream/40 hover:text-alert">
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-center gap-2">
        <input
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          onKeyDown={(e) => isSubmitEnter(e) && add()}
          placeholder="対応状況名"
          className="min-w-0 flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
        />
        <button className="btn-pill-outline shrink-0 text-xs" onClick={add}>
          追加（最後尾＝最も優先度低）
        </button>
      </div>
    </div>
  );
}

function PresetListEditor({
  presets,
  onAdd,
  onRemove,
  placeholder,
}: {
  presets: string[];
  onAdd: (value: string) => void;
  onRemove: (value: string) => void;
  placeholder: string;
}) {
  const [newValue, setNewValue] = useState("");

  function add() {
    const v = newValue.trim();
    if (!v) return;
    onAdd(v);
    setNewValue("");
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {presets.length === 0 && <p className="text-xs text-cream/40">まだ何も登録されていません。</p>}
        {presets.map((p) => (
          <span
            key={p}
            className="flex items-center gap-1.5 rounded-full border border-cream/20 bg-ink px-2.5 py-1 text-xs text-cream"
          >
            {p}
            <button onClick={() => onRemove(p)} aria-label={`${p}を削除`} className="text-cream/40 hover:text-alert">
              ✕
            </button>
          </span>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <input
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          onKeyDown={(e) => isSubmitEnter(e) && add()}
          placeholder={placeholder}
          className="flex-1 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream"
        />
        <button className="btn-pill-outline text-xs" onClick={add}>
          追加
        </button>
      </div>
    </div>
  );
}

// ON/OFFのスイッチ1つと、その下の短い説明(スマホでは title が出ないので文字で見せる)
function SettingSwitch({ on, onToggle, label, caption }: { on: boolean; onToggle: () => void; label: string; caption?: string }) {
  return (
    <div>
      <button role="switch" aria-checked={on} data-toggle className={on ? "btn-pill text-xs" : "btn-pill-outline text-xs"} onClick={onToggle}>
        {label}: {on ? "ON" : "OFF"}
      </button>
      {caption && <p className="mt-1 text-[11px] leading-snug text-cream/55">{caption}</p>}
    </div>
  );
}

// 保存量の表示用(1024単位)
function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)}KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)}MB`;
  return `${(n / 1024 ** 3).toFixed(1)}GB`;
}
