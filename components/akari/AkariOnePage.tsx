"use client";

import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { segmentsAccumulatedMs } from "@/lib/tasks";
import { formatClock, formatMsClock } from "@/lib/time";
import { AKARI_FORGOT_LATCH_KEY, computeAkariDrafts, mergeForgotLatch, parseForgotLatch, type AkariDraftInput } from "@/lib/akari/drafts";
import { parseFeedback, AKARI_FEEDBACK_KEY } from "@/lib/akari/feedback";
import { useSetting } from "@/lib/settings";
import { useWaitingSettings } from "@/lib/waitingSettings";
import type { DailyTask } from "@/lib/types";
import AkariDraftTray from "./AkariDraftTray";

// 「灯りの書記」(森の新しい形)の一頁。本日の作業の「実行中」の中身を、
// いま(計測中の1件)・灯りの下書き・つぎ(次の予定3件)の三つに絞り、
// それ以外の今の森の表示はすべて下の「ほかの表示」に畳んで残す(機能は削らない)。
// 計測の開始・一時停止・終了は TodaySection の同じ処理を受け取って呼ぶだけで、ここでは時間を計らない

export interface AkariHandlers {
  startTask: (task: DailyTask) => void | Promise<void>;
  pauseTask: (task: DailyTask) => void | Promise<void>;
  finishTask: (task: DailyTask) => void | Promise<void>;
  /** 「少し前に終わってた」: 終わった時刻を選んで終了する窓を開く */
  finishAt: (task: DailyTask) => void;
  addTask: () => void;
  openPendingTab: () => void;
  workLabel: (task: DailyTask) => string;
  /** 止め忘れの下書きを確定した後の、通常の「終了」と同じ後処理(紐づく先の完了確認・中断した作業の再開) */
  afterForgotStop?: (taskId: string) => void;
}

/** 「分ける」で寄せる先(ほかの表示の中の仮計測のカードを包む目印のid。TodaySection が付ける) */
export const AKARI_PROVISIONAL_ANCHOR = "akari-provisional-card";

export interface AkariOnePageProps {
  now: number;
  today: string;
  tasks: DailyTask[];
  /** 下書きを作る材料(今日の作業・今以外) */
  draftInput: Omit<AkariDraftInput, "now" | "today" | "dailyTasks" | "feedback" | "waiting" | "dueSoon">;
  predictedSecondsByTaskId: Map<string, number>;
  projectedFinishByTaskId: Map<string, number>;
  handlers: AkariHandlers;
  /** 下書きの「分ける」で、仮計測の分割の欄(ほかの表示の中)を開く */
  onOpenProvisional: () => void;
}

const MIN = 60_000;

export default function AkariOnePage({
  now,
  today,
  tasks,
  draftInput,
  predictedSecondsByTaskId,
  projectedFinishByTaskId,
  handlers,
  onOpenProvisional,
}: AkariOnePageProps) {
  const [feedbackJson] = useSetting(AKARI_FEEDBACK_KEY, "");
  const feedback = useMemo(() => parseFeedback(feedbackJson), [feedbackJson]);
  // 返事待ちの催促どき(朝の段取りの案に使う)は、ToDoの設定と同じ値を使う
  const { waitingTags, nudgeDays } = useWaitingSettings();
  const waiting = useMemo(() => ({ tags: waitingTags, nudgeDays }), [waitingTags, nudgeDays]);
  // 起動時の「期日が近いTodo」の窓(components/TodoReminderModal.tsx)の代わりに、段取りの下書きへ
  // 「近く期日が来るもの」を並べる。窓と同じ設定(知らせる・何日前から)を使う
  const [reminderEnabled] = useSetting("todo.reminderEnabled", "true");
  const [reminderDaysBefore] = useSetting("todo.reminderDaysBefore", "1");
  const dueSoon = useMemo(
    () => (reminderEnabled === "true" ? { daysBefore: Math.max(0, Number(reminderDaysBefore) || 0) } : null),
    [reminderEnabled, reminderDaysBefore],
  );
  // 下書きは1分ごとに作り直せば足りる(毎秒の描き直しで全実績をなめ直さない)
  const minute = Math.floor(now / MIN);
  const computed = useMemo(
    () => computeAkariDrafts({ ...draftInput, now: minute * MIN, today, dailyTasks: tasks, feedback, waiting, dueSoon }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      minute,
      today,
      tasks,
      feedback,
      waiting,
      dueSoon,
      draftInput.records,
      draftInput.todos,
      draftInput.masters,
      draftInput.projectTitleById,
      draftInput.workStart,
      draftInput.workEnd,
      draftInput.breaks,
      draftInput.lastActivityAt,
    ],
  );
  // 一度出した止め忘れの下書きは、確定・却下・区間が閉じるまで留めておく(lib/akari/drafts.ts mergeForgotLatch)。
  // 戻ってきて操作すると「最後の操作」が進み、作り直しで下書きが消えてしまうため
  const [latchJson, setLatchJson] = useSetting(AKARI_FORGOT_LATCH_KEY, "");
  const { drafts, latch } = useMemo(
    () => mergeForgotLatch(computed, parseForgotLatch(latchJson), tasks, feedback, today),
    [computed, latchJson, tasks, feedback, today],
  );
  const nextLatchJson = latch.length ? JSON.stringify(latch) : "";
  useEffect(() => {
    if (nextLatchJson !== latchJson) setLatchJson(nextLatchJson);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextLatchJson, latchJson]);

  const running = tasks.find((t) => t.status === "running" && !t.isProvisional) ?? null;
  const provisionalRunning = tasks.some((t) => t.status === "running" && t.isProvisional && t.date === today);
  const paused = running ? null : (tasks.find((t) => t.status === "paused" && !t.isProvisional) ?? null);
  const pending = useMemo(() => tasks.filter((t) => t.status === "pending" && !t.isProvisional).sort((a, b) => a.order - b.order), [tasks]);
  const next = pending.slice(0, 3);
  const restCount = pending.length - next.length;

  return (
    <div className="akari-page" data-testid="akari-page">
      <div className="akari-main">
        <NowCard
          now={now}
          current={running ?? paused}
          nextTask={pending[0] ?? null}
          provisionalRunning={provisionalRunning}
          predictedSeconds={running || paused ? (predictedSecondsByTaskId.get((running ?? paused)!.id) ?? 0) : 0}
          projectedFinish={running ? projectedFinishByTaskId.get(running.id) : undefined}
          handlers={handlers}
        />
        <AkariDraftTray
          drafts={drafts}
          today={today}
          onSplitProvisional={() => onOpenProvisional()}
          onForgotStopAccepted={handlers.afterForgotStop}
        />
      </div>
      <aside className="akari-side" aria-labelledby="akari-next-title">
        <section className="akari-next panel">
          <h2 id="akari-next-title" className="akari-label">
            つぎ
          </h2>
          {next.length === 0 ? (
            <p className="akari-quiet">予定している作業はありません</p>
          ) : (
            <ul className="akari-next-list">
              {next.map((t) => (
                <li key={t.id} className="akari-next-row" data-testid="akari-next">
                  <span className="min-w-0 flex-1">
                    <span className="akari-next-name">{handlers.workLabel(t)}</span>
                    <span className="akari-cat">{t.category}</span>
                  </span>
                  <button
                    className="akari-btn akari-btn-small"
                    onClick={() => void handlers.startTask(t)}
                    aria-label={`「${handlers.workLabel(t)}」を開始`}
                  >
                    開始
                  </button>
                </li>
              ))}
            </ul>
          )}
          {restCount > 0 && (
            <button className="akari-link" onClick={handlers.openPendingTab}>
              ほかの予定（{restCount}件）
            </button>
          )}
        </section>
      </aside>
    </div>
  );
}

function NowCard({
  now,
  current,
  nextTask,
  provisionalRunning,
  predictedSeconds,
  projectedFinish,
  handlers,
}: {
  now: number;
  current: DailyTask | null;
  nextTask: DailyTask | null;
  provisionalRunning: boolean;
  predictedSeconds: number;
  projectedFinish?: number;
  handlers: AkariHandlers;
}) {
  if (!current) {
    return (
      <section className="akari-now panel" aria-labelledby="akari-now-title" data-testid="akari-now">
        <h2 id="akari-now-title" className="akari-label">
          いま
        </h2>
        <p className="akari-now-idle">
          {provisionalRunning ? "仮計測中です（何をしているかは、あとで下書きで確かめられます）" : "いまは何も計っていません"}
        </p>
        {nextTask ? (
          <button className="akari-btn akari-btn-main akari-btn-wide" onClick={() => void handlers.startTask(nextTask)}>
            つぎの「{handlers.workLabel(nextTask)}」を開始
          </button>
        ) : (
          <button className="akari-btn akari-btn-wide" onClick={handlers.addTask}>
            作業を追加
          </button>
        )}
      </section>
    );
  }
  const isRunning = current.status === "running";
  const elapsedMs = segmentsAccumulatedMs(current, now);
  const over = predictedSeconds > 0 && elapsedMs > predictedSeconds * 1000;
  return (
    <section
      className="akari-now panel"
      aria-labelledby="akari-now-title"
      data-testid="akari-now"
      data-state={isRunning ? "running" : "paused"}
      // 見えている間は画面下の「計測中の帯」を出さない(同じ作業が二重に並ばないように。TodaySectionが見ている印)
      data-running-card={isRunning ? "true" : undefined}
    >
      <h2 id="akari-now-title" className="akari-label">
        <span className="akari-dot akari-dot-moss" aria-hidden="true" />
        いま{!isRunning && <span className="akari-paused-tag">一時停止中</span>}
      </h2>
      <p className="akari-now-name">{handlers.workLabel(current)}</p>
      <p className="akari-cat">{current.category}</p>
      <p className={`akari-now-timer num${over ? " is-over" : ""}`} role="timer" aria-label={`経過 ${formatMsClock(elapsedMs)}`}>
        {formatMsClock(elapsedMs)}
      </p>
      {predictedSeconds > 0 && (
        <p className="akari-quiet">
          予測 {Math.round(predictedSeconds / 60)}分
          {isRunning && projectedFinish && !over ? ` ・ ${formatClock(projectedFinish)}ごろ終わる見込み` : ""}
          {over ? " ・ 予測を超えています" : ""}
        </p>
      )}
      <div className="akari-actions">
        <button className="akari-btn akari-btn-main" onClick={() => void handlers.finishTask(current)}>
          終了
        </button>
        {isRunning ? (
          <button className="akari-btn" onClick={() => void handlers.pauseTask(current)}>
            中断
          </button>
        ) : (
          <button className="akari-btn" onClick={() => void handlers.startTask(current)}>
            再開
          </button>
        )}
        {isRunning && (
          <button className="akari-btn akari-btn-quiet" onClick={() => handlers.finishAt(current)}>
            少し前に終わってた
          </button>
        )}
      </div>
    </section>
  );
}

/** 「ほかの表示」を開いているか(設定に置き、開き直しても同じにする) */
export const AKARI_OTHERS_OPEN_KEY = "akari.othersOpen";

/**
 * 灯りの書記の時は、一頁を上に出し、渡された今の森の表示(children)を「ほかの表示」に畳む。
 * 畳んでいる間も children は描いたまま(hidden で見えなくするだけ)にする。中にはデイリーチャレンジ・
 * バックアップの声かけなど、描かれている間に働く処理を持つ表示があるので、外すと止まってしまうため。
 * そうでない時は children をそのまま返す(今の森の見た目・動きは一切変えない)
 */
export function AkariLayoutSwitch({
  active,
  renderPage,
  children,
}: {
  active: boolean;
  /** openFold(寄せる先の要素のid): ほかの表示を開き、その要素(無ければほかの表示の頭)へ寄せる */
  renderPage: (api: { openFold: (scrollToId?: string | false) => void }) => ReactNode;
  children: ReactNode;
}) {
  const [openRaw, setOpenRaw] = useSetting(AKARI_OTHERS_OPEN_KEY, "false");
  const open = openRaw === "true";
  const foldRef = useRef<HTMLDivElement>(null);
  const openFold = useCallback(
    (scrollToId?: string | false) => {
      setOpenRaw("true");
      if (scrollToId === false) return;
      // 開いた中身が描かれてから、寄せる
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
          const target = (scrollToId && document.getElementById(scrollToId)) || foldRef.current;
          target?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        }),
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  if (!active) return <>{children}</>;
  return (
    <>
      {renderPage({ openFold })}
      <div className="akari-fold" ref={foldRef}>
        <button
          className="fold-head akari-fold-head"
          onClick={() => setOpenRaw(open ? "false" : "true")}
          aria-expanded={open}
          aria-controls="akari-fold-body"
          data-testid="akari-fold"
        >
          <span className="section-title">ほかの表示</span>
          <span aria-hidden="true">{open ? "▼ たたむ" : "▶ 開く"}</span>
        </button>
        <div id="akari-fold-body" className="akari-fold-body" hidden={!open}>
          {children}
        </div>
      </div>
    </>
  );
}
