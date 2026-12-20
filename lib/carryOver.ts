import { db, uid } from "./db";
import { shiftDateStr } from "./time";
import type { DailyTask } from "./types";

// 🌟持ち越し。🌟を付けた作業は、その日のうちに完了しないと翌日(次に開いた日)にも自動で入る。
// 完了するまで毎日続く。昨日以前の記録は書き換えず、今日の分として未着手の作業を新しく作るだけ。
export const CARRY_OVER_LOOKBACK_DAYS = 14;
export const CARRY_OVER_LAST_RUN_KEY = "carryOver.lastRun";

function keyOf(t: Pick<DailyTask, "masterTaskId" | "category" | "name">): string {
  return t.masterTaskId ? `m:${t.masterTaskId}` : `n:${t.category}\u0000${t.name}`;
}

/** 今日に持ち越すべき過去の作業を選ぶ(純粋関数)。同じ作業は一番新しい日の分だけを見る */
export function pickCarryOverTasks(past: DailyTask[], today: string, todayTasks: DailyTask[]): DailyTask[] {
  const latest = new Map<string, DailyTask>();
  for (const t of past) {
    if (!t.carryOver || t.isProvisional || t.date >= today) continue;
    const k = keyOf(t);
    const cur = latest.get(k);
    if (!cur || t.date > cur.date || (t.date === cur.date && t.order > cur.order)) latest.set(k, t);
  }
  const todayKeys = new Set(todayTasks.filter((t) => !t.isProvisional).map(keyOf));
  return [...latest.values()]
    // 一番新しい日の分が完了していれば持ち越さない。今日すでに同じ作業があれば重ねない
    .filter((t) => t.status !== "done" && !todayKeys.has(keyOf(t)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
}

/** 今日の作業へ持ち越しを入れる。1日1回(設定に日付を残す)。作った件数を返す */
export async function applyCarryOver(today: string): Promise<number> {
  return db.transaction("rw", db.dailyTasks, db.settings, async () => {
    if ((await db.settings.get(CARRY_OVER_LAST_RUN_KEY))?.value === today) return 0;
    await db.settings.put({ key: CARRY_OVER_LAST_RUN_KEY, value: today });
    const from = shiftDateStr(today, -CARRY_OVER_LOOKBACK_DAYS);
    const past = await db.dailyTasks.where("date").between(from, today, true, false).toArray();
    const todayTasks = await db.dailyTasks.where("date").equals(today).toArray();
    const picks = pickCarryOverTasks(past, today, todayTasks);
    if (picks.length === 0) return 0;
    const base = todayTasks.reduce((m, t) => Math.max(m, t.order + 1), 0);
    const created: DailyTask[] = picks.map((t, i) => ({
      id: uid(),
      date: today,
      order: base + i,
      masterTaskId: t.masterTaskId,
      category: t.category,
      name: t.name,
      estimatedSeconds: t.estimatedSeconds,
      hasPlan: t.hasPlan,
      status: "pending",
      segments: [],
      accumulatedMs: 0,
      isSpontaneous: t.isSpontaneous,
      carryOver: true,
      ...(t.method ? { method: t.method } : {}),
      ...(t.projectId ? { projectId: t.projectId } : {}),
      ...(t.todoTaskId ? { todoTaskId: t.todoTaskId } : {}),
    }));
    await db.dailyTasks.bulkAdd(created);
    return created.length;
  });
}
