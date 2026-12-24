import { daysBetweenDateStrs } from "./time";
import { effectiveDueDate } from "./todo";
import type { DailyTask, ProjectItem, TodoTask } from "./types";

// 自動書き出しの中身を組み立てる(画面に依存しない部分)。
// 読む側(別のブラウザ・そこにいるClaude)が計算をやり直さなくて済むよう、画面で計算している
// 期限の状態・残日数・超過日数・経過時間は、ここで一緒に入れる

export const AUTO_EXPORT_NOW_FILE = "koutei-now.json";
export const AUTO_EXPORT_ALL_FILE = "koutei-all.json";
export const AUTO_EXPORT_NOTICE = "【社外秘】このファイルは工程表の自動書き出しです。社外・クラウドへ送らないでください。";

export type DueState = "overdue" | "today" | "soon" | "later" | "none";

/** 期日の状態。soonは7日以内(今日・超過を除く) */
export function dueInfo(dueDate: string | undefined, today: string): { dueState: DueState; daysLeft: number | null; overdueDays: number } {
  if (!dueDate) return { dueState: "none", daysLeft: null, overdueDays: 0 };
  const daysLeft = daysBetweenDateStrs(today, dueDate);
  if (daysLeft < 0) return { dueState: "overdue", daysLeft, overdueDays: -daysLeft };
  if (daysLeft === 0) return { dueState: "today", daysLeft, overdueDays: 0 };
  return { dueState: daysLeft <= 7 ? "soon" : "later", daysLeft, overdueDays: 0 };
}

/** 作業の経過時間(分)。計測中の区間は今まで、確定分と手で足した分も含める */
export function elapsedMinutes(t: DailyTask, nowMs: number): number {
  const open = t.segments.find((s) => s.end === undefined)?.start;
  const ms = (t.accumulatedMs ?? 0) + (t.manualAdjustmentMs ?? 0) + (open ? Math.max(0, nowMs - open) : 0);
  return Math.round(ms / 60000);
}

export function derivedTodos(todos: TodoTask[], today: string) {
  const subsByParent = new Map<string, TodoTask[]>();
  for (const t of todos) if (t.parentTaskId) subsByParent.set(t.parentTaskId, [...(subsByParent.get(t.parentTaskId) ?? []), t]);
  return todos
    .filter((t) => !t.completed)
    .map((t) => {
      const due = t.parentTaskId ? t.dueDate : effectiveDueDate(t, subsByParent.get(t.id) ?? []);
      return {
        id: t.id,
        title: t.title,
        parentTaskId: t.parentTaskId ?? null,
        dueDate: due ?? null,
        ...dueInfo(due, today),
        tag: t.tag ?? null,
        category: t.category ?? null,
        customer: t.customer ?? null,
        important: !!t.important,
        projectId: t.projectId ?? null,
        notes: t.notes ?? null,
      };
    })
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));
}

export function derivedProjects(projects: ProjectItem[], today: string) {
  return projects
    .filter((p) => !p.completedAt)
    .map((p) => {
      const stages = p.stages ?? [];
      return {
        id: p.id,
        title: p.title,
        category: p.category,
        dueDate: p.dueDate,
        ...dueInfo(p.dueDate, today),
        tag: p.tag ?? null,
        stageTotal: stages.length,
        stageDone: stages.filter((s) => s.completed).length,
      };
    })
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));
}

export function buildNowSnapshot(
  input: { dailyTasks: DailyTask[]; todoTasks: TodoTask[]; projects: ProjectItem[] },
  today: string,
  nowMs: number
) {
  const todos = derivedTodos(input.todoTasks, today);
  const todayTasks = input.dailyTasks
    .filter((t) => t.date === today)
    .sort((a, b) => a.order - b.order)
    .map((t) => ({
      id: t.id,
      category: t.category,
      name: t.name,
      status: t.status,
      plannedMinutes: Math.round((t.estimatedSeconds ?? 0) / 60),
      elapsedMinutes: elapsedMinutes(t, nowMs),
      startedAt: t.startedAt ? new Date(t.startedAt).toISOString() : null,
      carryOver: !!t.carryOver,
      todoTaskId: t.todoTaskId ?? null,
    }));
  return {
    app: "koutei-hyo",
    kind: "now",
    exportedAt: new Date(nowMs).toISOString(),
    today,
    summary: {
      todoOverdue: todos.filter((t) => t.dueState === "overdue").length,
      todoDueToday: todos.filter((t) => t.dueState === "today").length,
      todoDueWithin7Days: todos.filter((t) => t.dueState === "soon").length,
      running: todayTasks.filter((t) => t.status === "running").length,
    },
    runningTask: todayTasks.find((t) => t.status === "running") ?? null,
    todayTasks,
    openTodos: todos,
    openProjects: derivedProjects(input.projects, today),
    _notice: AUTO_EXPORT_NOTICE,
  };
}

/** 添付の画像・メール本文などの巨大なdata URLは、読む側に不要で重いので長さだけ残す */
export function stripBlobs(_key: string, value: unknown): unknown {
  if (typeof value === "string" && value.length > 2000 && value.startsWith("data:")) {
    return `[添付データ省略 ${value.length}文字]`;
  }
  return value;
}
