"use client";

import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { buzz } from "@/lib/haptics";
import { cardOverrunClass, cardRunningClass, emphasisTextClass, getRiskTier, hazardBarClass, overrunLabel, riskBadgeClasses, riskBadgeLabel, runningLabel } from "@/lib/theme";
import { baseAccumulatedMs, segmentsAccumulatedMs } from "@/lib/tasks";
import { CONDITION_LEVELS } from "@/lib/condition";
import { isStageDone } from "@/lib/projectStage";
import { formatClock, formatHms, formatMsClock } from "@/lib/time";
import { todoParentTitle } from "@/lib/todoLabel";
import ConditionGlyph from "@/components/ui/ConditionGlyph";
import TaskClock from "@/components/ui/TaskClock";
import Icon from "@/components/ui/Icon";
import { RangeBand } from "@/components/viz/RangeBand";
import type { DurationRange } from "@/lib/visuals";
import type { AutoAllocationResult } from "@/lib/allocate";
import type { ThemedMode } from "@/lib/theme";
import type { ConditionLog, DailyTask, ProjectItem, TodoTask } from "@/lib/types";

// 森モードの計測中カードの傾き(マウスの位置に合わせて最大±3°と、動く光の照り)。
// 見た目は CSS 側で (hover:hover) and (pointer:fine) かつ動きを減らす設定でない時だけ効く。
// ここではタッチや他モードでは変数を書かないだけにする
const TILT_MAX_DEG = 3;
let tiltMql: MediaQueryList | null = null;
function tiltEnabled(): boolean {
  if (typeof window === "undefined" || document.documentElement.dataset.visualMode !== "home") return false;
  tiltMql ??= window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
  return tiltMql.matches;
}
/** ボタンや入力の上では傾きを変えない(押す瞬間に的が動かないように) */
const TILT_FREEZE_SELECTOR = "button, a, input, select, textarea, label, [role='button']";
function clearTilt(el: HTMLElement) {
  for (const k of ["--tilt-rx", "--tilt-ry", "--spec-x", "--spec-y"]) el.style.removeProperty(k);
  el.removeAttribute("data-tilting");
}

const RANK_MEDALS = ["🥇", "🥈", "🥉"];

// 作業カード1枚分に必要な、本日の作業タブ全体で共有している状態と操作。
// 作業ごとに変わるのはtaskだけなので、それ以外はまとめて1つのオブジェクトで受け取る
export interface TaskCardContext {
  now: number;
  themedMode: ThemedMode | null;
  va11hallaMode: boolean;
  wordingThemedMode: ThemedMode | null;
  emphasizeRunning: boolean;
  conditionEnabled: boolean;
  standardWorkEnd: string;
  nextTaskId: string | null;
  provisionalActive: boolean;
  effectiveLastStopTime: number | null;
  runningTaskIds: Set<string>;
  runningTaskKeys: Set<string>;
  favoriteMasterIds: Set<string>;
  predictedSecondsByTaskId: Map<string, number>;
  projectedFinishByTaskId: Map<string, number>;
  topRankedKeys: Map<string, number>;
  effectiveAllocation: AutoAllocationResult | null;
  projectMap: Map<string, ProjectItem>;
  projectTotalSeconds: Map<string, number>;
  todoTaskMap: Map<string, TodoTask>;
  draggingTaskId: string | null;
  setDraggingTaskId: (id: string | null) => void;
  conditionEditTaskId: string | null;
  setConditionEditTaskId: (id: string | null) => void;
  taskOwnConditionLog: (task: DailyTask) => ConditionLog | null;
  taskDisplayConditionLevel: (task: DailyTask) => string | null;
  startTask: (task: DailyTask, startAt?: number) => Promise<void>;
  pauseTask: (task: DailyTask) => Promise<void>;
  finishTask: (task: DailyTask, endAtOverride?: number) => Promise<void>;
  deleteTask: (task: DailyTask) => Promise<void>;
  reorderPendingTask: (draggedId: string, targetId: string) => Promise<void>;
  toggleTaskFavorite: (task: DailyTask) => Promise<void>;
  toggleAutoStart: (task: DailyTask) => Promise<void>;
  toggleLinkedProjectComplete: (project: ProjectItem) => Promise<void>;
  completeLinkedTodo: (todoTaskId: string) => Promise<void>;
  setTaskCondition: (task: DailyTask, level: string) => Promise<void>;
  clearTaskCondition: (task: DailyTask) => Promise<void>;
  onRequestStageConfirm: (task: DailyTask) => void;
  setEditingTask: (task: DailyTask | null) => void;
  setDeletingCompletedTask: (task: DailyTask | null) => void;
  setAddTimeTask: (task: DailyTask | null) => void;
  setManualFinishTaskTarget: (task: DailyTask | null) => void;
  setFinishAtTask: (task: DailyTask | null) => void;
  setSecondaryProjectsTask: (task: DailyTask | null) => void;
  onOpenTodoDetail: (taskId: string) => void;
  onOpenProjectEdit: (projectId: string) => void;
  /** 過去に使った手段(Excel・マクロ・Claudeなど)の候補。手段の入力欄に出す */
  methodSuggestions: string[];
  /** 作業マスタごとの、これまでの所要時間の幅(計測中のカードに「いつもの幅」として描く) */
  durationRangeByMaster: Map<string, DurationRange>;
  /** 計測中のカードに時計(TaskClock)を出すか(設定 today.showTaskClock)。カードごとに設定を読むと、
   *  400件並ぶ日にDBの見張りが400個になるので、本日の作業タブでまとめて読んで渡す */
  showTaskClock: boolean;
  /** 本日の体調ログ。完了カードの体調表示(taskOwnConditionLog等)が依存するので、
   *  完了カードの描き直しを省く判定(下のmemo)で、変わったかどうかを見るために渡す */
  conditionLogs: ConditionLog[] | undefined;
  /** 完了した作業の「分ける…」「まとめる…」(⋯ の中) */
  onSplitTask?: (task: DailyTask) => void;
  onMergeTask?: (task: DailyTask) => void;
  /** 予定のカードを1つ上/下へ(スマホではドラッグで並べ替えられないため ⋯ の中に出す) */
  movePendingTask?: (task: DailyTask, dir: -1 | 1) => void;
  /** 予定のカードの並び(上へ/下へを端で押せなくするため) */
  pendingOrderIds?: string[];
}

// 手段(この作業をどんなやり方でしているか: Excel・マクロ・Claudeなど)の行。計測中・一時停止中・予定の
// カードではその場で入れたり変えたりできる。実績を手段ごとに比べられるよう、計測中に明示しておく。
// 完了した作業は、実績の合算先が手段で変わるため、ここでは表示だけにして変更は「編集」から行う
function MethodRow({ task, suggestions }: { task: DailyTask; suggestions: string[] }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.method ?? "");
  const method = task.method?.trim();
  const editable = task.status !== "done";
  if (!editable && !method) return null;
  if (editing) {
    const listId = `method-list-${task.id}`;
    const save = async () => {
      await db.dailyTasks.update(task.id, { method: draft.trim() || undefined });
      setEditing(false);
    };
    return (
      <form
        className="flex items-center gap-1.5 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <span className="shrink-0 text-cream/60">🛠 手段</span>
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          list={listId}
          placeholder="例: Excel、マクロ、Claude"
          aria-label="手段"
          className="min-w-0 flex-1 rounded border border-cream/25 bg-ink px-2 py-1 text-xs text-cream"
        />
        <datalist id={listId}>
          {suggestions.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <button type="submit" className="btn-pill shrink-0 px-2.5 py-1 text-xs">
          保存
        </button>
        <button type="button" className="shrink-0 px-1 text-cream/50" onClick={() => setEditing(false)} aria-label="やめる">
          ✕
        </button>
      </form>
    );
  }
  if (!editable) {
    return <p className="text-xs text-cream/70">🛠 手段: {method}</p>;
  }
  return (
    <button
      type="button"
      className={`-m-1 self-start p-1 text-left text-xs ${method ? "text-cream/80" : task.status === "running" ? "text-cream/60 underline decoration-dotted" : "text-cream/45 underline decoration-dotted"}`}
      onClick={() => {
        setDraft(task.method ?? "");
        setEditing(true);
      }}
      data-testid="task-method"
    >
      🛠 {method ? `手段: ${method}` : "手段を入れる"}
    </button>
  );
}

// 本日の作業タブの作業カード1枚(状態・経過・予測・紐づく案件/ToDo・操作ボタン)
function TaskCard({ task, ctx }: { task: DailyTask; ctx: TaskCardContext }) {
  const {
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
    startTask,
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
    onRequestStageConfirm,
    setEditingTask,
    setDeletingCompletedTask,
    setAddTimeTask,
    setManualFinishTaskTarget,
    setFinishAtTask,
    setSecondaryProjectsTask,
    onOpenTodoDetail,
    onOpenProjectEdit,
  } = ctx;
  const elapsedMs = segmentsAccumulatedMs(task, now);
  const estMs = task.estimatedSeconds * 1000;
  const predictedSecondsForTask = predictedSecondsByTaskId.get(task.id) ?? 0;
  const predMs = predictedSecondsForTask * 1000;
  const overEstimate = predictedSecondsForTask > 0 && elapsedMs > predMs;
  const remainingMs = predMs - elapsedMs;
  const showClock = ctx.showTaskClock && task.status === "running";
  const isNext = task.id === nextTaskId;
  const taskRankKey = task.masterTaskId ?? `${task.category}::${task.name}`;
  const topRank = topRankedKeys.get(taskRankKey);
  const isRunningOverrun = task.status === "running" && overEstimate;
  const riskTier =
    themedMode && isRunningOverrun && predictedSecondsForTask > 0
      ? getRiskTier(elapsedMs / predMs, themedMode)
      : null;
  const overrunCardAnim = themedMode ? cardOverrunClass(themedMode) : "card-overrun";
  const runningCardAnim = themedMode ? cardRunningClass(themedMode) : "card-running";
  const cardClass =
    task.status === "running"
      ? isRunningOverrun
        ? va11hallaMode
          ? `border-v11-pink ring-2 ring-v11-pink/70 bg-v11-pink/[0.06] ${overrunCardAnim}`
          : `border-alert ring-2 ring-alert/70 bg-alert/[0.05] ${overrunCardAnim}`
        : va11hallaMode
          ? `border-v11-cyan ring-2 ring-v11-cyan/50 bg-v11-cyan/[0.05] ${runningCardAnim}`
          : `border-cream ring-2 ring-cream/50 bg-cream/[0.04] ${runningCardAnim}`
      : task.status === "paused"
        ? "border-cream/40"
        : isNext
          ? "border-cream/60 ring-1 ring-cream/40"
          : "";
  const isBlockedByEmphasis = emphasizeRunning && runningTaskIds.size > 0 && !runningTaskIds.has(task.id);
  const dimmed = task.status !== "done" && (provisionalActive || isBlockedByEmphasis);
  const duplicateRunning =
    task.status !== "running" && runningTaskKeys.has(`${task.category}::${task.name}`);
  const controlsDisabled = provisionalActive || isBlockedByEmphasis;
  // 図書館モードではカードスタックのスワイプ操作(左スワイプ=後回し)がドラッグ並べ替えを
  // 兼ねるため、ネイティブdraggableは無効にする(有効のままだとポインタベースのスワイプ検知と
  // ブラウザのHTML5ドラッグが競合し、スワイプが反応しなくなる)
  const isDraggable = task.status === "pending";
  // たまにしか使わない操作(時間を足す・かかった時間だけ記録・計測中の🎯予想)は「⋯」に畳む。
  // カードごとにボタンが5つ並ぶと、次に押すもの(開始・再開・終了)が埋もれて探すことになっていた。
  // 開け閉めは状態(予定/計測中/一時停止)ごとに覚える。予定で開けたまま開始しても、計測中は閉じた形から始まる
  const [moreToggle, setMoreToggle] = useState<{ status: DailyTask["status"]; open: boolean } | null>(null);
  // 計測中のカードで🎯予想を入れてある時は、入れた値が隠れないよう最初から開いておく
  const moreDefaultOpen = task.status === "running" && !!task.guessSeconds;
  const moreOpen = moreToggle?.status === task.status ? moreToggle.open : moreDefaultOpen;
  // 「⏪ 少し前に終わってた」の開け閉め。計測の区切り(開始時刻)ごとに覚え、一時停止→再開で閉じた形に戻す
  const openSegmentStart = task.segments.find((sg) => sg.end === undefined)?.start ?? null;
  const [finishEarlierAt, setFinishEarlierAt] = useState<number | null>(null);
  const finishEarlierOpen = task.status === "running" && openSegmentStart !== null && finishEarlierAt === openSegmentStart;
  // 傾きの更新は1フレームに1回まで(rAFで間引く)
  const tiltFrame = useRef<number | null>(null);
  const tiltPoint = useRef<{ x: number; y: number } | null>(null);
  const onTiltMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || !tiltEnabled()) return;
    if ((e.target as Element).closest?.(TILT_FREEZE_SELECTOR)) return;
    tiltPoint.current = { x: e.clientX, y: e.clientY };
    if (tiltFrame.current !== null) return;
    const el = e.currentTarget;
    tiltFrame.current = requestAnimationFrame(() => {
      tiltFrame.current = null;
      const p = tiltPoint.current;
      if (!p) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      // -1〜1 に正規化(中央が0)
      const nx = Math.max(-1, Math.min(1, ((p.x - r.left) / r.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((p.y - r.top) / r.height) * 2 - 1));
      el.style.setProperty("--tilt-rx", `${(-ny * TILT_MAX_DEG).toFixed(2)}deg`);
      el.style.setProperty("--tilt-ry", `${(nx * TILT_MAX_DEG).toFixed(2)}deg`);
      el.style.setProperty("--spec-x", `${((nx * r.width) / 2).toFixed(1)}px`);
      el.style.setProperty("--spec-y", `${((ny * r.height) / 2).toFixed(1)}px`);
      el.setAttribute("data-tilting", "true");
    });
  };
  // 計測中でなくなったら(一時停止・完了)残った傾きを消す。外れる時は待っている rAF も止める
  const cardRef = useRef<HTMLDivElement | null>(null);
  const isRunning = task.status === "running";
  useEffect(() => {
    if (isRunning) return;
    if (cardRef.current) clearTilt(cardRef.current);
  }, [isRunning]);
  useEffect(
    () => () => {
      if (tiltFrame.current !== null) cancelAnimationFrame(tiltFrame.current);
    },
    [],
  );
  const onTiltLeave = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tiltFrame.current !== null) cancelAnimationFrame(tiltFrame.current);
    tiltFrame.current = null;
    tiltPoint.current = null;
    clearTilt(e.currentTarget);
  };
  const guessInput = (
    <div className="flex items-center gap-1 text-xs text-cream/40">
      <span title="開始前後に自分で予想を立てておくと、完了時に的中度が見られます">🎯予想</span>
      <input
        type="number"
        min={0}
        value={task.guessSeconds ? Math.round(task.guessSeconds / 60) : ""}
        onChange={(e) => {
          const min = Number(e.target.value);
          db.dailyTasks.update(task.id, {
            guessSeconds: Number.isFinite(min) && min > 0 ? Math.round(min * 60) : undefined,
          });
        }}
        placeholder="-"
        className="w-12 rounded border border-cream/20 bg-ink px-1 py-0.5 text-right tabular-nums text-cream"
      />
      <span>分</span>
    </div>
  );
  const moreButton = (
    <button
      type="button"
      className={`-my-1 ml-auto rounded-full px-3 py-1 text-base leading-none ${moreOpen ? "text-cream" : "text-cream/50"} hover:text-cream`}
      onClick={() => setMoreToggle({ status: task.status, open: !moreOpen })}
      aria-label="そのほかの操作"
      aria-expanded={moreOpen}
      title="そのほかの操作"
    >
      ⋯
    </button>
  );
  // 計測中・一時停止中の削除(「⋯」の中)。角の✕と同じくaria-labelは「削除」
  const foldDeleteButton = (
    <button className="btn-pill-outline text-xs text-cream/70 hover:text-alert" onClick={() => deleteTask(task)} aria-label="削除">
      ✕ 削除
    </button>
  );
  return (
    <div
      key={task.id}
      draggable={isDraggable}
      onDragStart={isDraggable ? () => setDraggingTaskId(task.id) : undefined}
      onDragEnd={isDraggable ? () => setDraggingTaskId(null) : undefined}
      onDragOver={isDraggable ? (e) => e.preventDefault() : undefined}
      onDrop={
        isDraggable
          ? (e) => {
              e.preventDefault();
              if (draggingTaskId) reorderPendingTask(draggingTaskId, task.id);
              setDraggingTaskId(null);
            }
          : undefined
      }
      // 完了した作業はカード全体を薄くしない。終了時刻の修正などで後から触ることが多いのに、
      // ボタンや時刻まで薄くなって見にくかったため。完了は左端の帯・バッジ・題名の色で示す
      // (完了したカードは「完了」タブにしか並ばないので、ほかの作業と見分ける必要も小さい)
      data-done={task.status === "done" ? "true" : undefined}
      data-running-card={task.status === "running" ? "true" : undefined}
      // 状態ごとの板の見た目(森の一時停止の琥珀など)をCSSだけで切り替えるための印。読むのはCSSだけ
      data-status={task.status}
      ref={cardRef}
      onPointerMove={task.status === "running" ? onTiltMove : undefined}
      onPointerLeave={task.status === "running" ? onTiltLeave : undefined}
      className={`panel relative p-4 transition-opacity ${cardClass} ${
        task.status !== "done" && dimmed ? "opacity-40" : ""
      } ${isDraggable ? "cursor-grab active:cursor-grabbing" : ""} ${
        draggingTaskId === task.id ? "opacity-30" : ""
      } ${draggingTaskId && draggingTaskId !== task.id && isDraggable ? "border-dashed" : ""}`}
    >
      {task.status === "done" && <div className="absolute inset-y-3 left-0 w-1 rounded-r bg-cream/35" aria-hidden />}
      {isRunningOverrun && (
        <div className={`absolute inset-x-0 top-0 rounded-t-2xl ${themedMode ? hazardBarClass(themedMode) : "hazard-bar"}`} />
      )}
      {/* 角の✕は予定のカードだけ。計測中・一時停止中は押し間違えると痛いので「⋯」の中に畳む */}
      {task.status === "pending" && (
        <button
          onClick={() => deleteTask(task)}
          className="absolute right-1 top-1 flex h-9 w-9 items-center justify-center text-cream/40 hover:text-alert"
          aria-label="削除"
        >
          ✕
        </button>
      )}
      {isDraggable && (
        <span className="absolute left-1 top-3 text-cream/30" aria-hidden title="ドラッグで並べ替え">
          ⠿
        </span>
      )}
      <div className={`flex flex-col gap-3 ${task.status === "pending" ? "pr-6" : ""} ${isDraggable ? "pl-4" : ""}`}>
        <div>
          {/* 狭い画面で、計測中の印や危険度バッジと並んだ「業務」「突発」が1文字ずつ縦に折り返していた。
              行ごと折り返し、言葉の途中では折り返さない */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-cream/60">
            <span className="flex flex-wrap items-center gap-x-1 gap-y-0.5 [&>*]:whitespace-nowrap">
              {task.status === "running" && !isRunningOverrun && (
                <span className={`flex items-center gap-1 font-bold ${va11hallaMode ? "text-v11-cyan" : "text-cream"}`}>
                  <span className={`h-2 w-2 animate-pulse rounded-full ${va11hallaMode ? "bg-v11-cyan" : "bg-alert"}`} />
                  {runningLabel(wordingThemedMode)}
                </span>
              )}
              {isRunningOverrun && (
                <span
                  className={`overrun-badge flex items-center gap-1 font-bold ${va11hallaMode ? "text-v11-pink" : themedMode ? emphasisTextClass(themedMode) : "text-alert"}`}
                >
                  <span className={`h-2 w-2 rounded-full ${va11hallaMode ? "bg-v11-pink" : "bg-alert"}`} />
                  {overrunLabel(wordingThemedMode)}
                </span>
              )}
              {/* 階級バッジはテーマの言い回し(森の「そよ風」など)がある時だけ。ふつうの言い回しでは
                  「超過」の印・赤い帯と重なるだけなので出さない */}
              {riskTier && themedMode && wordingThemedMode && (
                <span
                  className={riskBadgeClasses(riskTier.level, themedMode)}
                  title={
                    wordingThemedMode === "va11halla"
                      ? "VA-11 HALL-A風モード: 予測超過の度合いに応じた注文階級"
                      : wordingThemedMode === "persona5"
                        ? "ペルソナ5風モード: 予告状に至るまでの盛り上がり階級"
                        : wordingThemedMode === "natsuyasumi"
                          ? "ぼくのなつやすみ風モード: 夏の天気になぞらえた進み具合"
                          : wordingThemedMode === "lobotomy"
                              ? "ロボトミーコーポレーション風モード: 予測超過の度合いに応じた警戒階級"
                              : "予測超過の度合いに応じた危険度バッジです"
                  }
                >
                  {riskBadgeLabel(riskTier, wordingThemedMode)}
                </span>
              )}
              {task.status === "paused" && <span className="chip" data-tone="caution">‖ 一時停止中</span>}
              {task.status === "done" && (
                <span className="chip" data-tone="accent">✅ 完了</span>
              )}
              <span className="chip">{task.category}</span>
              {/* 突発は「予定外」なだけで遅れではないため、警告の珊瑚色ではなく注意の琥珀色にする */}
              {task.isSpontaneous && <span className="chip" data-tone="caution">突発</span>}
              {isNext && task.status === "pending" && <span className="chip" data-tone="accent">▶ 次の作業</span>}
            </span>
            {/* 操作の印(☆・✎・🏷️)は札と混ざらないよう、右端にひとまとめにする */}
            <span className="ml-auto mr-2 flex items-center gap-2.5">
              <button
                onClick={() => toggleTaskFavorite(task)}
                // 押せる範囲だけを広げる(見た目の位置は変えない)。小さすぎて押しにくかった
                className={`-m-1.5 p-1.5 ${favoriteMasterIds.has(task.masterTaskId ?? "") ? "text-alert" : "text-cream/40 hover:text-cream"}`}
                aria-label={favoriteMasterIds.has(task.masterTaskId ?? "") ? "お気に入り解除" : "お気に入りに追加"}
                title={favoriteMasterIds.has(task.masterTaskId ?? "") ? "お気に入り解除" : "お気に入りに追加"}
              >
                {favoriteMasterIds.has(task.masterTaskId ?? "") ? <Icon emoji="★" filled /> : <Icon emoji="☆" />}
              </button>
              <button
                onClick={() => setEditingTask(task)}
                className="-m-1.5 p-1.5 text-cream/40 hover:text-cream"
                aria-label="編集"
              >
                <Icon emoji="✎" />
              </button>
              <button
                onClick={() => setSecondaryProjectsTask(task)}
                className={`-m-1.5 p-1.5 ${(task.secondaryProjectIds?.length ?? 0) > 0 ? "text-alert" : "text-cream/40 hover:text-cream"}`}
                aria-label="追加の案件タグ"
                title="兼務・並行作業向けに、主案件以外の案件にも時間を按分できます"
              >
                <Icon emoji="🏷️" />{(task.secondaryProjectIds?.length ?? 0) > 0 ? task.secondaryProjectIds!.length : ""}
              </button>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* 計測中の作業は、何を計っているかが一目で分かるよう名前を一回り大きくする */}
            <span
              className={`font-display font-bold ${task.status === "running" ? "hero-name text-xl leading-snug" : "text-base"} ${task.status === "done" ? "text-cream/65" : ""}`}
            >
              {task.name}
            </span>
            {task.carryOver && (
              <span title="🌟持ち越し: 今日中に終わらなければ明日にも入ります" aria-label="持ち越し" data-testid="carryover-mark">
                <Icon emoji="🌟" filled />
              </span>
            )}
            {topRank !== undefined && (
              <span className="chip" data-tone="caution">
                {RANK_MEDALS[topRank]} 集計ランキング{topRank + 1}位
              </span>
            )}
          </div>
          {task.projectId &&
            projectMap.get(task.projectId) &&
            (() => {
              const linkedProject = projectMap.get(task.projectId!)!;
              const linkedStage = task.stageId ? linkedProject.stages?.find((s) => s.id === task.stageId) : undefined;
              const stageDone = linkedStage ? isStageDone(linkedStage) : false;
              const stageCountBased = linkedStage?.targetCount != null;
              return (
                <>
                  {/* 案件名は「元案件」の枠1か所にまとめる(以前は「案件: ◯◯」と二重に出ていた) */}
                  <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-cream/15 bg-ink/40 px-2.5 py-1.5 text-xs">
                    <span className="text-cream/50"><Icon emoji="📁" /> 元案件:</span>
                    <button
                      onClick={() => onOpenProjectEdit(linkedProject.id)}
                      className={`font-bold hover:underline ${
                        linkedProject.completedAt ? "text-cream/40 line-through" : "text-cream"
                      }`}
                    >
                      {linkedProject.title}
                      {linkedStage && `／${linkedStage.title}`}
                    </button>
                    {(projectTotalSeconds.get(task.projectId!) ?? 0) > 0 && (
                      <span className="tabular-nums text-cream/60">累計 {formatHms(projectTotalSeconds.get(task.projectId!)!)}</span>
                    )}
                    {linkedStage ? (
                      stageDone ? (
                        <span className="text-[10px] text-cream/40">
                          段階完了済み{stageCountBased && `（${linkedStage.completedCount ?? 0}/${linkedStage.targetCount}件）`}
                        </span>
                      ) : (
                        <button
                          className="btn-pill-outline px-2 py-0.5 text-[10px]"
                          onClick={() => onRequestStageConfirm(task)}
                        >
                          {stageCountBased ? "件数を進める" : "✓ 段階を完了にする"}
                        </button>
                      )
                    ) : linkedProject.completedAt ? (
                      <span className="text-[10px] text-cream/40">案件完了済み</span>
                    ) : (
                      <button
                        className="btn-pill-outline px-2 py-0.5 text-[10px]"
                        onClick={() => toggleLinkedProjectComplete(linkedProject)}
                      >
                        ✓ 案件を完了にする
                      </button>
                    )}
                    <button
                      className="text-cream/40 hover:text-cream"
                      onClick={() => onOpenProjectEdit(linkedProject.id)}
                      aria-label="編集"
                      title="案件タブで詳細を編集"
                    >
                      ✎
                    </button>
                  </div>
                </>
              );
            })()}
          {task.todoTaskId &&
            todoTaskMap.get(task.todoTaskId) &&
            (() => {
              const linkedTodo = todoTaskMap.get(task.todoTaskId!)!;
              return (
                <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-cream/15 bg-ink/40 px-2.5 py-1.5 text-xs">
                  <span className="text-cream/50"><Icon emoji="📌" /> 元Todo:</span>
                  <button
                    onClick={() => onOpenTodoDetail(linkedTodo.id)}
                    className={`font-bold hover:underline ${
                      linkedTodo.completed ? "text-cream/40 line-through" : "text-cream"
                    }`}
                  >
                    {/* サブタスクは単体の名前では分からないため、親タスク名を添える */}
                    {todoParentTitle(linkedTodo, todoTaskMap) && (
                      <span className="font-normal text-cream/50">{todoParentTitle(linkedTodo, todoTaskMap)} › </span>
                    )}
                    {linkedTodo.title}
                  </button>
                  {linkedTodo.completed ? (
                    <span className="text-[10px] text-cream/40">完了済み</span>
                  ) : (
                    <button
                      className="btn-pill-outline px-2 py-0.5 text-[10px]"
                      onClick={() => completeLinkedTodo(task.todoTaskId!)}
                    >
                      ✓ Todoを完了にする
                    </button>
                  )}
                  <button
                    className="text-cream/40 hover:text-cream"
                    onClick={() => onOpenTodoDetail(linkedTodo.id)}
                    aria-label="編集"
                    title="Todoタブで詳細を編集"
                  >
                    ✎
                  </button>
                </div>
              );
            })()}
          {task.scheduledTime && task.status === "pending" && (
            <div className="flex items-center gap-2 text-xs">
              {task.autoStartDisabled ? (
                <span className="text-cream/50" title="この時刻になっても自動的には開始されません">
                  ⏰ {task.scheduledTime}{task.timeboxEnd ? `〜${task.timeboxEnd}` : ""}（自動開始OFF）
                </span>
              ) : (
                <span className="font-bold text-alert" title="この時刻になったら自動的に差し込み開始されます">
                  ⏰ {task.timeboxEnd ? `${task.scheduledTime}〜${task.timeboxEnd} の枠で自動開始` : `${task.scheduledTime} に自動開始`}
                </span>
              )}
              <button
                onClick={() => toggleAutoStart(task)}
                className="text-cream/40 underline hover:text-cream"
              >
                {task.autoStartDisabled ? "自動開始をONにする" : "自動開始をOFFにする"}
              </button>
            </div>
          )}
          <MethodRow task={task} suggestions={ctx.methodSuggestions} />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-cream/50 [&>span+span]:before:mr-2 [&>span+span]:before:text-cream/25 [&>span+span]:before:content-['·']">
            {predictedSecondsForTask > 0 ? (
              <span className="font-bold text-cream/70">予測 {durationLabel(predMs)}</span>
            ) : (
              <span className="text-cream/40" title="マスタの実績がまだ十分にないため、目安の「予測」を算出できません">
                予測 データ不足
              </span>
            )}
            {task.hasPlan === true && (
              <span className="text-cream/40" title="この作業に個人で設定した目標時間です（工程の判断には使われません）">
                目標 {durationLabel(estMs)}
              </span>
            )}
            {/* 計測中で時計を出している時は、時計の下に同じ見込みが出るので省く */}
            {projectedFinishByTaskId.has(task.id) && !showClock && (
              <span className="text-cream/70">
                {formatClock(projectedFinishByTaskId.get(task.id)!)}ごろ終わる見込み
              </span>
            )}
            {effectiveAllocation?.allocatedMsByTaskId.has(task.id) && (
              <span
                className="text-cream/50"
                title={`${standardWorkEnd}までに収めるための目標ペース（自動配分）`}
              >
                配分目安 {durationLabel(effectiveAllocation.allocatedMsByTaskId.get(task.id)!)}
              </span>
            )}
          </div>
          {task.note && <div className="mt-0.5 text-xs italic text-cream/50">📝 {task.note}</div>}
          {duplicateRunning && (
            <div className="text-xs text-alert">同じ作業を計測中のため開始できません</div>
          )}
        </div>
        <div className="space-y-2">
          {/* 計測中・一時停止中は、経過時間を左に大きく、残り/超過を右に、その下に予測に対する
              進み具合の帯を通す(以前は右寄せの時間と丸い目盛りで、左側が大きく空いていた) */}
          {(task.status === "running" || task.status === "paused") && (
            <div>
              {/* 広い画面では時計を経過時間のすぐ右に寄せる(右端まで離れると、二つが同じ作業のものに見えない) */}
              <div className={`flex justify-between gap-3 ${showClock ? "items-center sm:justify-start sm:gap-12" : "items-end"}`}>
                <div className={showClock ? "min-w-0 space-y-1.5" : "contents"}>
                  <div
                    className={`num leading-none ${task.status === "running" ? "timer-big text-4xl sm:text-5xl" : "text-2xl"} ${task.status === "running" && !overEstimate && !va11hallaMode ? "timer-hero" : ""} ${task.status === "paused" ? "timer-paused" : ""} ${
                      overEstimate ? (va11hallaMode ? "text-v11-pink" : "text-alert") : task.status === "paused" ? "text-cream/70" : "text-cream"
                    } ${isRunningOverrun ? (themedMode ? "overrun-flicker-intense" : "overrun-flicker") : ""}`}
                  >
                    {formatMsClock(elapsedMs)}
                  </div>
                  {predictedSecondsForTask > 0 && (
                    <div
                      className={`pb-0.5 text-xs tabular-nums ${showClock ? "" : "text-right"} ${
                        remainingMs < 0 ? (va11hallaMode ? "text-v11-pink" : "font-bold text-alert") : "text-cream/60"
                      }`}
                    >
                      {remainingMs >= 0 ? `残り ${formatMsClock(remainingMs)}` : `超過 ${formatMsClock(-remainingMs)}`}
                    </div>
                  )}
                </div>
                {/* 計測中は、今の時刻を針で、終わる見込みまでを文字盤の帯で見せる(数字だけではピンと来ないため) */}
                {showClock && (
                  <TaskClock
                    now={now}
                    startMs={task.segments.find((sg) => sg.end === undefined)?.start ?? now}
                    endMs={projectedFinishByTaskId.get(task.id) ?? (predictedSecondsForTask > 0 ? now + remainingMs : undefined)}
                  />
                )}
              </div>
              {predictedSecondsForTask > 0 && (
                // 超過中は珊瑚色の帯を森の苔の塗りで上書きしないよう、溝の飾り(progress-track)を外す
                <div className={`relative mt-2 h-1.5 overflow-hidden rounded-full bg-cream/10 ${overEstimate ? "" : "progress-track"}`} aria-hidden="true">
                  <div
                    className={`h-full rounded-full transition-[width] duration-1000 ${
                      overEstimate ? (va11hallaMode ? "bg-v11-pink" : "bg-alert") : "bg-[rgb(var(--accent-rgb))]"
                    } ${task.status === "paused" ? "opacity-50" : ""}`}
                    style={{ width: `${Math.min(100, (elapsedMs / predMs) * 100)}%` }}
                  />
                </div>
              )}
              {/* これまでの所要時間の幅の中で、今どのあたりか(計測中だけ) */}
              {task.status === "running" && task.masterTaskId && ctx.durationRangeByMaster.get(task.masterTaskId) && (
                <RangeBand range={ctx.durationRangeByMaster.get(task.masterTaskId)!} elapsedMs={elapsedMs} />
              )}
            </div>
          )}
          {(task.status === "pending" || task.status === "paused") && (
            // 🎯予想は開始の前に立てるものなので、予定・一時停止のカードではそのまま出す。
            // 計測中は「⋯」の中に畳み、「⋯」はボタンの下の「⏪」と同じ行に置く
            <div className="flex min-h-[1.75rem] items-center justify-between gap-2">
              {guessInput}
              {moreButton}
            </div>
          )}
          {task.status !== "done" && (
            // 操作は横一列に均等に並べる(右寄せで折り返すと、行ごとに位置がばらばらになっていた)
            <div className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2 [&>button]:w-full [&>button]:whitespace-nowrap [&>button]:px-2 [&>button]:py-2">
            {task.status === "pending" && (
              <>
                <button
                  className="btn-pill text-xs"
                  disabled={controlsDisabled || duplicateRunning}
                  onClick={() => startTask(task)}
                >
                  開始
                </button>
                {/* 前の作業を止めた時刻が今とほぼ同じなら、ふつうの開始/再開と区別がつかないので出さない */}
                {effectiveLastStopTime && now - effectiveLastStopTime >= 60_000 && (
                  <button
                    className="btn-pill-outline text-xs"
                    disabled={controlsDisabled || duplicateRunning}
                    onClick={() => startTask(task, effectiveLastStopTime)}
                    title="前の作業が終了/一時停止した時刻から、この作業が始まっていたことにします"
                  >
                    {formatClock(effectiveLastStopTime)}から開始
                  </button>
                )}
                {moreOpen && (
                  // 文言が長く1マス(5.5rem)には収まらないので、2マス分使う
                  <button
                    className="btn-pill-outline col-span-2 text-xs"
                    disabled={controlsDisabled}
                    onClick={() => setManualFinishTaskTarget(task)}
                  >
                    かかった時間だけ記録
                  </button>
                )}
              </>
            )}
            {task.status === "running" && (
              <>
                <button className="btn-pill-outline text-xs" disabled={controlsDisabled} onClick={() => pauseTask(task)}>
                  一時停止
                </button>
                <FinishButton task={task} disabled={controlsDisabled} finishTask={finishTask} onLongPress={() => setFinishEarlierAt(openSegmentStart)} />
              </>
            )}
            {task.status === "paused" && (
              <>
                {/* 一時停止中の作業で次に押すのはたいてい「再開」なので、こちらを塗りつぶしの主ボタンにする
                    (以前は「終了」が塗りつぶしで、再開のつもりで終了を押しやすかった) */}
                <button
                  className="btn-pill text-xs"
                  disabled={controlsDisabled || duplicateRunning}
                  onClick={() => startTask(task)}
                >
                  再開
                </button>
                {/* 前の作業を止めた時刻が今とほぼ同じなら、ふつうの開始/再開と区別がつかないので出さない */}
                {effectiveLastStopTime && now - effectiveLastStopTime >= 60_000 && (
                  <button
                    className="btn-pill-outline text-xs"
                    disabled={controlsDisabled || duplicateRunning}
                    onClick={() => startTask(task, effectiveLastStopTime)}
                    title="前の作業が終了/一時停止した時刻から、この作業が再開していたことにします"
                  >
                    {formatClock(effectiveLastStopTime)}から再開
                  </button>
                )}
                {moreOpen && (
                  <button
                    className="btn-pill-outline text-xs"
                    disabled={controlsDisabled}
                    onClick={() => setAddTimeTask(task)}
                  >
                    時間を足す
                  </button>
                )}
                <button className="btn-pill-outline text-xs" disabled={controlsDisabled} onClick={() => finishTask(task)}>
                  終了
                </button>
                {moreOpen && (
                  // 文言が長く1マス(5.5rem)には収まらないので、2マス分使う
                  <button
                    className="btn-pill-outline col-span-2 text-xs"
                    disabled={controlsDisabled}
                    onClick={() => setManualFinishTaskTarget(task)}
                  >
                    かかった時間だけ記録
                  </button>
                )}
                {moreOpen && foldDeleteButton}
              </>
            )}
            </div>
          )}
          {task.status === "pending" && moreOpen && ctx.movePendingTask && (
            (() => {
              const ids = ctx.pendingOrderIds ?? [];
              const idx = ids.indexOf(task.id);
              return (
                <div className="flex items-center gap-2" data-testid="pending-reorder">
                  <span className="caption">並び</span>
                  <button
                    className="btn-pill-outline px-3 py-1.5 text-xs"
                    disabled={idx <= 0}
                    onClick={() => ctx.movePendingTask?.(task, -1)}
                    aria-label="上へ"
                  >
                    ▲ 上へ
                  </button>
                  <button
                    className="btn-pill-outline px-3 py-1.5 text-xs"
                    disabled={idx < 0 || idx >= ids.length - 1}
                    onClick={() => ctx.movePendingTask?.(task, 1)}
                    aria-label="下へ"
                  >
                    ▼ 下へ
                  </button>
                </div>
              );
            })()
          )}
          {task.status === "running" && (
            <>
              {/* 主ボタンの下の1行に、左に「⏪」、右に「⋯」をまとめる(以前は別々の行で、カードが縦に伸びていた) */}
              <div className="flex min-h-[1.75rem] items-center justify-between gap-2">
                <button
                  className={`-my-1 rounded-full px-2 py-1 text-xs ${finishEarlierOpen ? "text-cream" : "text-cream/55"} hover:text-cream`}
                  disabled={controlsDisabled}
                  onClick={() => setFinishEarlierAt(finishEarlierOpen ? null : openSegmentStart)}
                  aria-expanded={finishEarlierOpen}
                  title="止め忘れていた時に、実際に終わった時刻で終了します(終了の長押しでも開きます)"
                >
                  ⏪ 少し前に終わってた
                </button>
                {moreButton}
              </div>
              {finishEarlierOpen && (
                <FinishEarlierOptions
                  task={task}
                  finishTask={finishTask}
                  onPickTime={() => {
                    setFinishEarlierAt(null);
                    setFinishAtTask(task);
                  }}
                />
              )}
              {/* 「⋯」で開く、たまにしか使わない操作 */}
              {moreOpen && (
                <div className="flex flex-wrap items-center gap-2 [&>button]:px-3 [&>button]:py-1.5">
                  {guessInput}
                  <button
                    className="btn-pill-outline ml-auto text-xs"
                    disabled={controlsDisabled}
                    onClick={() => setAddTimeTask(task)}
                  >
                    時間を足す
                  </button>
                  {foldDeleteButton}
                </div>
              )}
            </>
          )}
          {task.status === "done" && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex flex-wrap items-baseline gap-x-3">
                {task.startedAt && task.endedAt && (
                  // 完了後にいちばん直したくなるのが開始・終了の時刻なので、押せば編集を開く
                  <button
                    onClick={() => setEditingTask(task)}
                    className="rounded px-1 text-sm font-bold tabular-nums text-cream/90 underline decoration-dotted underline-offset-2 hover:bg-cream/10"
                    title="開始・終了の時刻などを直す"
                  >
                    {formatClock(task.startedAt)}〜{formatClock(task.endedAt)}
                  </button>
                )}
                <span className="num text-lg text-cream/80">{formatMsClock(elapsedMs)}</span>
                {!!task.guessSeconds &&
                  (() => {
                    const actualSeconds = Math.round(baseAccumulatedMs(task) / 1000);
                    if (actualSeconds <= 0) return null;
                    const guessMin = Math.round(task.guessSeconds! / 60);
                    const actualMin = Math.round(actualSeconds / 60);
                    const diffPct = Math.round((Math.abs(actualSeconds - task.guessSeconds!) / task.guessSeconds!) * 100);
                    const label =
                      diffPct <= 10 ? "🎯ほぼ的中" : actualSeconds > task.guessSeconds! ? `${diffPct}%長引いた` : `${diffPct}%早く終わった`;
                    return (
                      <span className="text-xs tabular-nums text-cream/60">
                        予想{guessMin}分→実績{actualMin}分・{label}
                      </span>
                    );
                  })()}
              </div>
              <span className="ml-auto flex items-center gap-1">
                <button className="text-xs text-cream/50 hover:text-alert" onClick={() => setDeletingCompletedTask(task)}>
                  削除
                </button>
                {(ctx.onSplitTask || ctx.onMergeTask) && moreButton}
              </span>
            </div>
          )}
          {/* 完了: 「⋯」で開く、時刻で分ける・ほかの完了とまとめる */}
          {task.status === "done" && moreOpen && (ctx.onSplitTask || ctx.onMergeTask) && (
            <div className="flex flex-wrap items-center gap-2 [&>button]:px-3 [&>button]:py-1.5" data-testid="done-more">
              {ctx.onSplitTask && task.startedAt && task.endedAt && (
                <button className="btn-pill-outline text-xs" onClick={() => ctx.onSplitTask?.(task)}>
                  分ける…
                </button>
              )}
              {ctx.onMergeTask && (
                <button className="btn-pill-outline text-xs" onClick={() => ctx.onMergeTask?.(task)}>
                  まとめる…
                </button>
              )}
            </div>
          )}
        </div>
        {conditionEnabled && task.status === "done" && (
          <div className="mt-2 border-t border-cream/10 pt-2">
            {(() => {
              const ownLog = taskOwnConditionLog(task);
              const displayLevel = taskDisplayConditionLevel(task);
              return (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setConditionEditTaskId(conditionEditTaskId === task.id ? null : task.id)}
                    className="flex items-center gap-1 text-xs text-cream/50 hover:text-cream"
                  >
                    {displayLevel ? (
                      <>
                        <ConditionGlyph level={displayLevel} size={16} />
                        <span>
                          {CONDITION_LEVELS.find((c) => c.level === displayLevel)?.label ?? displayLevel}
                          {!ownLog && <span className="text-cream/30">（直前から）</span>}
                        </span>
                      </>
                    ) : (
                      <span>体調: 記録なし（タップして記録）</span>
                    )}
                  </button>
                  {conditionEditTaskId === task.id && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CONDITION_LEVELS.map((c) => (
                        <button
                          key={c.level}
                          onClick={() => setTaskCondition(task, c.level)}
                          aria-label={c.label}
                          title={c.label}
                          className={displayLevel === c.level ? "btn-pill p-1" : "btn-pill-outline p-1"}
                        >
                          <ConditionGlyph level={c.level} size={18} />
                        </button>
                      ))}
                      {ownLog && (
                        <button
                          onClick={() => clearTaskCondition(task)}
                          className="text-xs text-cream/40 hover:text-alert"
                        >
                          記録を削除
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
      {/* 森: 傾けた時の動く照り(CSS の .tilt-spec。ほかのモード・タッチでは出さない) */}
      {task.status === "running" && <span className="tilt-spec" aria-hidden="true" />}
    </div>
  );}

// 完了したカードは1秒ごとの描き直しを省く。ctxは本日の作業タブの描画ごとに作り直される(nowが毎秒進む)ため、
// そのままだと完了が400件並ぶ日は毎秒400枚を描き直していた。完了カードが実際に読む値だけを比べ、
// どれも同じなら描き直さない。作業そのもの(task)はDBの変更で新しいオブジェクトになるので、
// 編集・時刻の修正などは必ず描き直される。計測中・一時停止中・予定のカードは経過時間や
// 「◯時から開始」がnowで変わるので、これまでどおり毎回描き直す。
// 描き直さない間のカードは、前の描画のctxの操作(関数)を持ち続ける。完了カードの操作は
// state setter・DBへの書き込み・下で比べている値(todoTaskMap・conditionLogsなど)しか使わないので、
// 古い関数でも結果は変わらない
function sameForDoneCard(a: { task: DailyTask; ctx: TaskCardContext }, b: { task: DailyTask; ctx: TaskCardContext }): boolean {
  const t = b.task;
  const x = a.ctx;
  const y = b.ctx;
  return (
    x.themedMode === y.themedMode &&
    x.va11hallaMode === y.va11hallaMode &&
    x.wordingThemedMode === y.wordingThemedMode &&
    x.conditionEnabled === y.conditionEnabled &&
    x.conditionLogs === y.conditionLogs &&
    (x.conditionEditTaskId === t.id) === (y.conditionEditTaskId === t.id) &&
    (x.nextTaskId === t.id) === (y.nextTaskId === t.id) &&
    (x.draggingTaskId === t.id) === (y.draggingTaskId === t.id) &&
    x.standardWorkEnd === y.standardWorkEnd &&
    x.runningTaskKeys.has(`${t.category}::${t.name}`) === y.runningTaskKeys.has(`${t.category}::${t.name}`) &&
    x.favoriteMasterIds.has(t.masterTaskId ?? "") === y.favoriteMasterIds.has(t.masterTaskId ?? "") &&
    x.topRankedKeys.get(t.masterTaskId ?? `${t.category}::${t.name}`) === y.topRankedKeys.get(t.masterTaskId ?? `${t.category}::${t.name}`) &&
    x.predictedSecondsByTaskId.get(t.id) === y.predictedSecondsByTaskId.get(t.id) &&
    x.projectedFinishByTaskId.get(t.id) === y.projectedFinishByTaskId.get(t.id) &&
    x.effectiveAllocation?.allocatedMsByTaskId.get(t.id) === y.effectiveAllocation?.allocatedMsByTaskId.get(t.id) &&
    x.projectMap === y.projectMap &&
    x.projectTotalSeconds === y.projectTotalSeconds &&
    x.todoTaskMap === y.todoTaskMap &&
    x.onOpenTodoDetail === y.onOpenTodoDetail &&
    x.onOpenProjectEdit === y.onOpenProjectEdit
  );
}

export default memo(TaskCard, (prev, next) => {
  if (prev.task !== next.task) return false;
  if (prev.ctx === next.ctx) return true;
  // 完了したまま(状態が変わっていない)カードだけ、読む値を比べて描き直しを省く
  return next.task.status === "done" && sameForDoneCard(prev, next);
});

// 「終了」。長押しで「少し前に終わってた」の候補(5分前・10分前・15分前・最後の打刻・時刻を指定)を開き、
// 時刻を打ち込まずに2タップで、実際に終わった時刻で終えられる
function FinishButton({
  task,
  disabled,
  finishTask,
  onLongPress,
}: {
  task: DailyTask;
  disabled: boolean;
  finishTask: (task: DailyTask, endAtOverride?: number) => Promise<void>;
  onLongPress: () => void;
}) {
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  return (
    <button
      className="btn-pill text-xs"
      disabled={disabled}
      onPointerDown={() => {
        longPressed.current = false;
        pressTimer.current = setTimeout(() => {
          longPressed.current = true;
          onLongPress();
          buzz(15);
        }, 500);
      }}
      onPointerUp={() => pressTimer.current && clearTimeout(pressTimer.current)}
      onPointerLeave={() => pressTimer.current && clearTimeout(pressTimer.current)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (longPressed.current) return;
        finishTask(task);
      }}
    >
      終了
    </button>
  );
}

// 「⏪ 少し前に終わってた」で開く候補。開いている間だけ打刻を読む
function FinishEarlierOptions({
  task,
  finishTask,
  onPickTime,
}: {
  task: DailyTask;
  finishTask: (task: DailyTask, endAtOverride?: number) => Promise<void>;
  onPickTime: () => void;
}) {
  const openStart = task.segments.find((s) => s.end === undefined)?.start ?? 0;
  // 計測を始めた後の打刻のうち最後のもの(「ここで終わった」と打刻しておいた時刻)
  const lastStamp = useLiveQuery(
    async () =>
      await db.quickStamps
        .where("date")
        .equals(task.date)
        .filter((s) => s.at > openStart && s.at < Date.now())
        .sortBy("at")
        .then((list) => list[list.length - 1]),
    [task.date, openStart]
  );
  const now = Date.now();
  const options = [5, 10, 15]
    .map((m) => ({ label: `${m}分前`, at: now - m * 60_000 }))
    .filter((o) => o.at > openStart);
  return (
    <div className="flex w-full flex-wrap gap-1.5" data-testid="finish-earlier">
      {options.map((o) => (
        <button key={o.label} className="btn-pill-outline px-3 py-1 text-xs" onClick={() => finishTask(task, o.at)}>
          {o.label}（{formatClock(o.at)}）
        </button>
      ))}
      {lastStamp && (
        <button className="btn-pill-outline px-3 py-1 text-xs" onClick={() => finishTask(task, lastStamp.at)}>
          📍 打刻の{formatClock(lastStamp.at)}
        </button>
      )}
      <button className="btn-pill-outline px-3 py-1 text-xs" onClick={onPickTime}>
        🕐 時刻を指定…
      </button>
    </div>
  );
}

/** 予測・目標などの長さを「1時間30分」「45分」のように読める形で出す(秒の桁は要らない) */
function durationLabel(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

