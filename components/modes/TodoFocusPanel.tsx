"use client";

import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { daysBetweenDateStrs, formatDateJp } from "@/lib/time";
import { useToday } from "@/lib/useToday";
import { showUndoToast } from "@/lib/toast";
import { addTodosToToday, undoAddTodosToToday } from "@/lib/todoToday";
import type { TodoTask } from "@/lib/types";

// ToDoモードの「本日の作業」の先頭。期限切れ・今日が期日・近い期日のToDoを、日数の大きな札つきで
// 期日の近い順に並べ、そこからひと押しで今日の予定に入れられる。残りの本日の作業は下にそのまま続く
const SOON_DAYS = 7;

function daysLabel(diff: number): string {
  if (diff > 0) return `${diff}日超過`;
  if (diff === 0) return "本日";
  return `あと${-diff}日`;
}

export default function TodoFocusPanel({ onOpenTodoDetail }: { onOpenTodoDetail: (id: string) => void }) {
  const today = useToday();
  const tasks = useLiveQuery(() => db.todoTasks.filter((t) => !t.completed && !!t.dueDate).toArray(), []);
  const todays = useLiveQuery(() => db.dailyTasks.where("date").equals(today).toArray(), [today]);
  if (!tasks || !todays) return null;
  const inToday = new Set(todays.filter((t) => t.todoTaskId).map((t) => t.todoTaskId!));
  const rows = tasks
    .map((t) => ({ t, diff: daysBetweenDateStrs(t.dueDate!, today) }))
    .filter((r) => r.diff >= -SOON_DAYS)
    .sort((a, b) => b.diff - a.diff || a.t.title.localeCompare(b.t.title, "ja"));
  const overdue = rows.filter((r) => r.diff > 0).length;
  const dueToday = rows.filter((r) => r.diff === 0).length;
  const soon = rows.length - overdue - dueToday;

  async function addOne(t: TodoTask) {
    const { added } = await addTodosToToday([{ task: t, category: t.category || "ToDo", workName: t.title }], today);
    if (added.length === 0) return;
    showUndoToast(`「${t.title}」を今日の予定に入れました`, () => {
      void undoAddTodosToToday(added.map((a) => a.id));
    });
  }

  return (
    <section className="panel mb-4 space-y-3 p-3" aria-label="ToDoの期日" data-testid="todo-focus">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-base font-bold text-cream">ToDoの期日</h2>
        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${overdue ? "bg-alert/20 text-alert" : "bg-cream/10 text-cream/50"}`}>超過 {overdue}</span>
        <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${dueToday ? "bg-caution/20 text-caution" : "bg-cream/10 text-cream/50"}`}>本日 {dueToday}</span>
        <span className="rounded-md bg-cream/10 px-2 py-0.5 text-xs font-bold text-cream/70">{SOON_DAYS}日以内 {soon}</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-cream/60">期限切れ・{SOON_DAYS}日以内のToDoはありません。</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map(({ t, diff }) => (
            <li key={t.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${diff > 0 ? "border-alert/40 bg-alert/5" : diff === 0 ? "border-caution/40 bg-caution/5" : "border-cream/15"}`}>
              <span
                className={`w-[4.5rem] shrink-0 rounded-md py-1 text-center text-sm font-bold tabular-nums ${diff > 0 ? "bg-alert/20 text-alert" : diff === 0 ? "bg-caution/20 text-caution" : "bg-cream/10 text-cream/80"}`}
                data-testid="todo-focus-days"
              >
                {daysLabel(diff)}
              </span>
              <button className="min-w-0 flex-1 text-left" onClick={() => onOpenTodoDetail(t.id)}>
                <span className="block truncate text-sm font-bold text-cream">{t.title}</span>
                <span className="block truncate text-[11px] text-cream/50">
                  {formatDateJp(t.dueDate!)}
                  {t.customer ? `・${t.customer}` : ""}
                </span>
              </button>
              {inToday.has(t.id) ? (
                <span className="shrink-0 text-xs text-cream/50">予定に入っています</span>
              ) : (
                <button className="btn-pill shrink-0 px-3 py-1.5 text-xs" onClick={() => addOne(t)}>
                  予定に入れる
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
