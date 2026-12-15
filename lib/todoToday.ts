import { db, uid } from "./db";
import { findOrCreateMasterTask } from "./master";
import { computeRemainingEstimatedSeconds } from "./tasks";
import type { DailyTask, TodoTask } from "./types";

// ToDoを本日の作業(予定)に入れる。1件でも、期限切れの一覧からまとめてでも同じ処理を通す。
// 作った作業は元のToDo(todoTaskId)に紐づき、ToDo(サブタスクなら親)が案件に紐づいていれば
// 作業時間がその案件に数えられるよう案件も付ける

export type TodoToTodayItem = { task: TodoTask; category: string; workName: string };

export async function addTodosToToday(
  items: TodoToTodayItem[],
  today: string
): Promise<{ added: DailyTask[]; skipped: number }> {
  const added: DailyTask[] = [];
  let skipped = 0;
  // 作業マスタの用意と見込み時間の計算は、件ごとに先に済ませる(作業マスタを作る処理は別のトランザクションを使うため)
  const prepared: { item: TodoToTodayItem; masterId: string; estimatedSeconds: number; projectId?: string }[] = [];
  for (const item of items) {
    const master = await findOrCreateMasterTask(item.category, item.workName, 0);
    const estimatedSeconds = await computeRemainingEstimatedSeconds(today, item.category, item.workName, master.estimatedSeconds);
    const parent = item.task.parentTaskId ? await db.todoTasks.get(item.task.parentTaskId) : undefined;
    prepared.push({ item, masterId: master.id, estimatedSeconds, projectId: item.task.projectId ?? parent?.projectId });
  }
  await db.transaction("rw", db.dailyTasks, async () => {
    const todays = await db.dailyTasks.where("date").equals(today).toArray();
    // 今日すでに入れてあるToDoは二重に入れない(連打や、別の画面から入れた直後でも)
    const already = new Set(todays.filter((t) => t.todoTaskId).map((t) => t.todoTaskId!));
    let order = todays.length;
    for (const p of prepared) {
      if (already.has(p.item.task.id)) {
        skipped++;
        continue;
      }
      const dailyTask: DailyTask = {
        id: uid(),
        date: today,
        order: order++,
        masterTaskId: p.masterId,
        category: p.item.category,
        name: p.item.workName,
        estimatedSeconds: p.estimatedSeconds,
        status: "pending",
        segments: [],
        accumulatedMs: 0,
        isSpontaneous: true,
        todoTaskId: p.item.task.id,
      };
      if (p.projectId) dailyTask.projectId = p.projectId;
      await db.dailyTasks.add(dailyTask);
      already.add(p.item.task.id);
      added.push(dailyTask);
    }
  });
  return { added, skipped };
}

/** 入れた予定を取り消す。まだ手を付けていない(予定のまま・計測なし)ものだけ消し、消した件数を返す */
export async function undoAddTodosToToday(ids: string[]): Promise<number> {
  let removed = 0;
  await db.transaction("rw", db.dailyTasks, async () => {
    for (const id of ids) {
      const t = await db.dailyTasks.get(id);
      if (!t || t.status !== "pending" || t.segments.length > 0 || t.accumulatedMs > 0) continue;
      await db.dailyTasks.delete(id);
      removed++;
    }
  });
  return removed;
}
