import { db } from "../db";
import { deleteMasterIfUnused, recomputeEstimateFromRecords } from "../master";
import { closeSegmentsAt, recordProvisionalUpTo } from "../provisionalSplit";
import { recordSpans } from "./drafts";
import { withQuietCompletion } from "./quiet";
import { recordSpanAsTask } from "../quickStamp";
import { finishDailyTask } from "../tasks";
import { todayStr } from "../time";
import { addTodosToToday, undoAddTodosToToday } from "../todoToday";
import type { DailyTask, WorkRecord } from "../types";
import type { ForgotStopDraft, GapDraft, PlanDraft } from "./types";

// 「灯りの書記」の下書きを確定する。どれも利用者が押した時だけ呼ぶ。
// 元に戻す(undoAkari)は、確定で書き換えた行が確定した直後のままの時だけ戻す
// (その後に変わっていれば何もせず false。新しいデータを上書きしない)

/** 元に戻すための控え。その日の作業・実績のうち、確定で変わった行の前と後 */
export type AkariUndo =
  | {
      kind: "snapshot";
      date: string;
      tasks: { id: string; before: DailyTask | null; after: DailyTask | null }[];
      records: { id: string; before: WorkRecord | null; after: WorkRecord | null }[];
      /** 実績が変わった作業マスタ(戻した後に想定時間を計算し直す) */
      masterIds: string[];
      /** 確定で新しく作った作業マスタ(戻した後、どこからも使われていなければ消す) */
      createdMasterIds: string[];
    }
  | { kind: "plan"; dailyTaskIds: string[] };

/**
 * 確定の結果。ok: true の undo() は undoAkari(undoInfo) と同じ(戻せたら true、その後に変わっていて戻さなかったら false)。
 * ok: false は何も書き換えていない(message をそのまま知らせに出せる)
 */
export type AkariApplyResult = { ok: true; undo: () => Promise<boolean>; undoInfo: AkariUndo } | { ok: false; message: string; undo?: undefined };

function okResult(undoInfo: AkariUndo): AkariApplyResult {
  return { ok: true, undo: () => undoAkari(undoInfo), undoInfo };
}

export const AKARI_CHANGED_MESSAGE = "その間に作業が変わりました。もう一度お確かめください";
/** 元に戻そうとした時、確定の後に作業が変わっていて戻さなかった時の知らせ */
export const AKARI_UNDO_REFUSED_MESSAGE = "その後に作業が変わったため、元に戻しませんでした";

type Snap = { tasks: Map<string, DailyTask>; records: Map<string, WorkRecord>; masterIds: Set<string> };

async function snapshot(date: string): Promise<Snap> {
  const tasks = await db.dailyTasks.where("date").equals(date).toArray();
  const records = await db.records.where("date").equals(date).toArray();
  const masterIds = (await db.masterTasks.toCollection().primaryKeys()) as string[];
  return { tasks: new Map(tasks.map((t) => [t.id, t])), records: new Map(records.map((r) => [r.id, r])), masterIds: new Set(masterIds) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function diff(date: string, before: Snap, after: Snap): AkariUndo {
  const tasks: Extract<AkariUndo, { kind: "snapshot" }>["tasks"] = [];
  for (const id of new Set([...before.tasks.keys(), ...after.tasks.keys()])) {
    const b = before.tasks.get(id) ?? null;
    const a = after.tasks.get(id) ?? null;
    if (!same(b, a)) tasks.push({ id, before: b, after: a });
  }
  const records: Extract<AkariUndo, { kind: "snapshot" }>["records"] = [];
  for (const id of new Set([...before.records.keys(), ...after.records.keys()])) {
    const b = before.records.get(id) ?? null;
    const a = after.records.get(id) ?? null;
    if (!same(b, a)) records.push({ id, before: b, after: a });
  }
  const masterIds = [
    ...new Set(
      [...tasks.flatMap((t) => [t.before?.masterTaskId, t.after?.masterTaskId]), ...records.flatMap((r) => [r.before?.masterTaskId, r.after?.masterTaskId])].filter(
        (v): v is string => !!v
      )
    ),
  ];
  const createdMasterIds = [...after.masterIds].filter((id) => !before.masterIds.has(id));
  return { kind: "snapshot", date, tasks, records, masterIds, createdMasterIds };
}

async function withSnapshot(date: string, fn: () => Promise<string | null>): Promise<AkariApplyResult> {
  const before = await snapshot(date);
  // 確定の中で通る finishDailyTask の完了の知らせ(判子)は出さない。灯りの「元に戻す」付きの知らせだけにする
  const rejected = await withQuietCompletion(fn);
  if (rejected) return { ok: false, message: rejected };
  return okResult(diff(date, before, await snapshot(date)));
}

/**
 * 記録のない時間の案を確定する。
 *  - 仮計測から作った案: 仮計測の draft.end までを、選んだ作業の完了した記録にする(lib/provisionalSplit.ts recordProvisionalUpTo。
 *    本日の作業の「仮計測を割り当てる」と同じ処理)。その後も計測中だった分は仮計測のまま残る
 *  - 空白の案: その時間を計測した作業として本日の作業に置き、完了にする(lib/quickStamp.ts recordSpanAsTask)
 */
export async function acceptGap(draft: GapDraft, choice: { category: string; name: string; masterTaskId?: string }): Promise<AkariApplyResult> {
  const category = choice.category.trim();
  const name = choice.name.trim();
  if (!category || !name) return { ok: false, message: "区分と作業名を入れてください" };
  if (draft.provisionalTaskId) {
    const p = await db.dailyTasks.get(draft.provisionalTaskId);
    if (!p || !p.isProvisional || p.status === "done") return { ok: false, message: AKARI_CHANGED_MESSAGE };
    // 案を作った後に仮計測の前の方を別の操作で割り当てていたら、見せた時間と違う分を記録しないよう断る
    if (closeSegmentsAt(p.segments, Date.now())[0]?.start !== draft.start) return { ok: false, message: AKARI_CHANGED_MESSAGE };
    return withSnapshot(p.date, async () => {
      const done = await recordProvisionalUpTo(p.id, draft.end, {
        kind: "new",
        category,
        name,
        estimatedSeconds: 0,
        masterTaskId: choice.masterTaskId,
        hasPlan: false,
      });
      return done ? null : AKARI_CHANGED_MESSAGE;
    });
  }
  if (!(draft.end > draft.start)) return { ok: false, message: AKARI_CHANGED_MESSAGE };
  const date = todayStr(new Date(draft.start));
  // 案を作った後にその時間を別の作業で記録していたら、二重に数えないよう断る
  // (本日の作業を通らずに足した実績の時間も数える)
  const overlapped =
    (await db.dailyTasks.where("date").equals(date).toArray()).some((t) =>
      t.segments.some((s) => s.start < draft.end && (s.end ?? Date.now()) > draft.start)
    ) ||
    (await db.records.where("date").equals(date).toArray()).some((r) =>
      recordSpans(r).some((s) => s.start < draft.end && s.end > draft.start)
    );
  if (overlapped) return { ok: false, message: AKARI_CHANGED_MESSAGE };
  return withSnapshot(date, async () => {
    await recordSpanAsTask(date, category, name, draft.start, draft.end);
    return null;
  });
}

/**
 * 止め忘れの案を確定する: 計測中の作業を draft.endAt で完了にする(本日の作業の「終了時刻を指定して完了」と同じ
 * lib/tasks.ts finishDailyTask の endAtMs)。中断した作業の自動再開・紐づく先の完了確認は画面の側の処理なので、
 * ここでは行わず、確定できた後に画面(TodaySection の afterFinish)が通常の終了と同じ後処理を呼ぶ
 */
export async function acceptForgotStop(draft: ForgotStopDraft): Promise<AkariApplyResult> {
  const t = await db.dailyTasks.get(draft.taskId);
  if (!t || t.status !== "running") return { ok: false, message: AKARI_CHANGED_MESSAGE };
  const open = t.segments.find((s) => s.end === undefined);
  if (!open || draft.endAt < open.start || draft.endAt > Date.now()) return { ok: false, message: AKARI_CHANGED_MESSAGE };
  return withSnapshot(t.date, async () => ((await finishDailyTask(t, { endAtMs: draft.endAt })) ? null : AKARI_CHANGED_MESSAGE));
}

/**
 * 朝の段取りの案(選んだ項目)を本日の作業の予定に入れる(lib/todoToday.ts addTodosToToday)。
 * 消えた・完了したToDoは飛ばす。入れたものが無ければ ok: false
 */
export async function acceptPlan(items: PlanDraft["items"], today: string = todayStr()): Promise<AkariApplyResult & { added?: number; skipped?: number }> {
  const prepared = [];
  for (const item of items) {
    const task = await db.todoTasks.get(item.todoId);
    if (!task || task.completed || task.archived) continue;
    prepared.push({ task, category: item.category.trim() || "ToDo", workName: task.title });
  }
  const { added, skipped } = prepared.length ? await addTodosToToday(prepared, today) : { added: [], skipped: 0 };
  if (added.length === 0) return { ok: false, message: "選んだToDoは、どれも今日すでに予定に入っています", added: 0, skipped };
  return { ...okResult({ kind: "plan", dailyTaskIds: added.map((t) => t.id) }), added: added.length, skipped };
}

/**
 * 確定を取り消す。確定で変えた行が、確定した直後のままの時だけ戻して true。
 * その後に変わっていれば(計測を始めた・名前を直した・同じ実績へ別の完了が合算された など)何もせず false。
 * 予定に入れた案は、まだ手を付けていない予定だけ消す(1件でも消せれば true)
 */
export async function undoAkari(u: AkariUndo): Promise<boolean> {
  if (u.kind === "plan") return (await undoAddTodosToToday(u.dailyTaskIds)) > 0;
  const ok = await db.transaction("rw", db.dailyTasks, db.records, async () => {
    for (const t of u.tasks) if (!same(await db.dailyTasks.get(t.id), t.after)) return false;
    for (const r of u.records) if (!same(await db.records.get(r.id), r.after)) return false;
    // 消した仮計測を戻す時、その後に別の仮計測ができていれば2つにしない
    const restoringProvisional = u.tasks.some((t) => t.before?.isProvisional && !t.after);
    if (restoringProvisional) {
      const others = (await db.dailyTasks.where("date").equals(u.date).toArray()).filter(
        (t) => t.isProvisional && !u.tasks.some((x) => x.id === t.id)
      );
      if (others.length > 0) return false;
    }
    for (const t of u.tasks) {
      if (t.before) await db.dailyTasks.put(t.before);
      else await db.dailyTasks.delete(t.id);
    }
    for (const r of u.records) {
      if (r.before) await db.records.put(r.before);
      else await db.records.delete(r.id);
    }
    return true;
  });
  if (!ok) return false;
  for (const id of u.createdMasterIds) await deleteMasterIfUnused(id);
  for (const id of u.masterIds) if (await db.masterTasks.get(id)) await recomputeEstimateFromRecords(id);
  return true;
}

