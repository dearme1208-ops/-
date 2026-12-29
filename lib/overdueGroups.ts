import type { TodoTask } from "./types";

// 期限切れのToDoを「誰の番か」で4つに分ける。日付順に混ぜて並べると、
// 押し忘れた定期業務に埋もれて、自分が動くものが見えなくなるため

export type OverdueGroupKey = "mine" | "waiting" | "hold" | "recurring";

export interface OverdueGroup {
  key: OverdueGroupKey;
  tasks: TodoTask[];
}

export const OVERDUE_GROUP_LABELS: Record<OverdueGroupKey, string> = {
  mine: "自分の番",
  waiting: "返事待ち",
  hold: "保留",
  recurring: "定期の押し忘れ",
};

export const HOLD_TAG = "保留";

const GROUP_ORDER: OverdueGroupKey[] = ["mine", "waiting", "hold", "recurring"];

/** 定期業務か。サブタスクは自分に繰り返しが無くても、親が繰り返しなら定期の一部とみなす */
export function isRecurringTodo(task: TodoTask, parentById: Map<string, TodoTask>): boolean {
  if (task.recurrence) return true;
  return !!task.parentTaskId && !!parentById.get(task.parentTaskId)?.recurrence;
}

/** 期限切れのToDoを、渡された並び順のまま4つに分ける(空のまとまりも返す) */
export function groupOverdueTodos(
  tasks: TodoTask[],
  opts: { parentById: Map<string, TodoTask>; tagOf: (t: TodoTask) => string | undefined; waitingTags: string[] }
): OverdueGroup[] {
  const buckets: Record<OverdueGroupKey, TodoTask[]> = { mine: [], waiting: [], hold: [], recurring: [] };
  for (const t of tasks) {
    const tag = opts.tagOf(t);
    if (isRecurringTodo(t, opts.parentById)) buckets.recurring.push(t);
    else if (tag === HOLD_TAG) buckets.hold.push(t);
    else if (tag && opts.waitingTags.includes(tag)) buckets.waiting.push(t);
    else buckets.mine.push(t);
  }
  return GROUP_ORDER.map((key) => ({ key, tasks: buckets[key] }));
}

/** タブやミニ表示に出す件数。定期の押し忘れは遅れではないので数えない */
export function countOverdueExceptRecurring(tasks: TodoTask[], parentById: Map<string, TodoTask>): number {
  return tasks.filter((t) => !isRecurringTodo(t, parentById)).length;
}
