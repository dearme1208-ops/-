import { db } from "./db";
import type { TodoTask } from "./types";

// 試し用の版だけで使う見本のデータ(会社名・件名はすべて架空)。ToDoが1件も無い時だけ入れられる。
// 見た目が決まったら、切り替えの部品(TodoLookSwitch)と一緒に外す

const LIST_ID = "trial-list";

const day = (offset: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const ago = (days: number) => Date.now() - days * 86_400_000;

export const isTrialHost = (): boolean => typeof window !== "undefined" && window.location.hostname.includes("overdue-inline-complete");

/** 見本を入れたらtrue(既に何か入っていれば何もしない) */
export async function addTrialSample(): Promise<boolean> {
  let order = 0;
  const t = (id: string, title: string, dueOffset: number | null, extra: Partial<TodoTask> = {}): TodoTask => ({
    id: `trial-${id}`,
    listId: LIST_ID,
    title,
    important: false,
    completed: false,
    order: order++,
    createdAt: ago(40),
    ...(dueOffset === null ? {} : { dueDate: day(dueOffset) }),
    ...extra,
  });
  const daily = { type: "daily", interval: 1 } as TodoTask["recurrence"];
  const weekly = { type: "weekly", interval: 1 } as TodoTask["recurrence"];
  const monthly = { type: "monthlyDate", interval: 1 } as TodoTask["recurrence"];
  const rows: TodoTask[] = [
    t("m1", "図面の差し替え", -6, { tag: "対応中", customer: "見本工業", category: "図面" }),
    t("m1a", "新しい図面を受け取る", null, { parentTaskId: "trial-m1", completed: true, completedAt: ago(3) }),
    t("m1b", "変わった寸法を確かめる", -5, { parentTaskId: "trial-m1", tag: "対応中" }),
    t("m1c", "古い図面を片付ける", null, { parentTaskId: "trial-m1" }),
    t("m2", "会議資料の作成", -5, { important: true, category: "会議" }),
    t("w1", "見積りの回答待ち", -12, { tag: "客先確認中", customer: "見本商事", category: "見積", tagChangedAt: ago(15) }),
    t("w2", "仕様の確認待ち", 2, { customer: "見本運輸", category: "見積" }),
    t("w2a", "材質の確認", 2, { parentTaskId: "trial-w2", tag: "社内確認中", tagChangedAt: ago(2) }),
    t("w2b", "荷姿の確認", null, { parentTaskId: "trial-w2" }),
    t("n1", "納入時刻の連絡", 0, { important: true, customer: "見本商事" }),
    t("n2", "来週の打ち合わせ準備", 9, { tag: "打ち合わせ" }),
    t("h1", "棚の配置換え", -17, { tag: "保留" }),
    t("r1", "日次の取り込み", -6, { recurrence: daily, category: "定期業務" }),
    t("r2", "日次の計上", -6, { recurrence: daily, category: "定期業務" }),
    t("r3", "週次のチェック", -6, { recurrence: weekly, category: "定期業務" }),
    t("r4", "月次の請求", -6, { recurrence: monthly, category: "定期業務", customer: "見本商事" }),
    t("r5", "在庫の確認", -5, { recurrence: daily, category: "定期業務" }),
  ];
  return db.transaction("rw", db.todoLists, db.todoTasks, db.settings, async () => {
    // 本物のデータがある所には決して混ぜない
    if ((await db.todoTasks.count()) > 0) return false;
    await db.todoLists.put({ id: LIST_ID, title: "見本", order: 0, createdAt: Date.now() });
    await db.todoTasks.bulkPut(rows);
    await db.settings.bulkPut([
      { key: "todo.bottomViewBar", value: "true" },
      { key: "ui.bottomTabBarStyle", value: "icon" },
      { key: "todo.showCompletedSubtasks", value: "false" },
      { key: "todo.reminderEnabled", value: "false" },
      { key: "todo.view", value: `list:${LIST_ID}` },
      { key: "todo.look", value: "title" },
      { key: "onboarding.completed", value: "true" },
      { key: "ui.whatsNewSeen", value: "2026-10-07" },
      { key: "backup.showNudge", value: "false" },
    ]);
    return true;
  });
}
