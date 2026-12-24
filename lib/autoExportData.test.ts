import { describe, expect, it } from "vitest";
import { buildNowSnapshot, dueInfo, stripBlobs } from "./autoExportData";
import type { DailyTask, TodoTask } from "./types";

describe("dueInfo", () => {
  it("期限の状態と残日数・超過日数を出す", () => {
    expect(dueInfo("2026-12-19", "2026-12-21")).toMatchObject({ dueState: "overdue", daysLeft: -2, overdueDays: 2 });
    expect(dueInfo("2026-12-21", "2026-12-21")).toMatchObject({ dueState: "today", daysLeft: 0 });
    expect(dueInfo("2026-12-28", "2026-12-21")).toMatchObject({ dueState: "soon", daysLeft: 7 });
    expect(dueInfo("2026-12-29", "2026-12-21")).toMatchObject({ dueState: "later" });
    expect(dueInfo(undefined, "2026-12-21")).toMatchObject({ dueState: "none", daysLeft: null });
  });
});

describe("buildNowSnapshot", () => {
  it("計測中の作業・ToDo件数・社外秘の注意書きを入れる", () => {
    const now = Date.parse("2026-12-21T10:00:00");
    const running = { id: "d", date: "2026-12-21", order: 0, category: "営業", name: "見積", estimatedSeconds: 600, status: "running", segments: [{ start: now - 5 * 60000 }], accumulatedMs: 60000, isSpontaneous: false } as DailyTask;
    const todo = (id: string, dueDate: string) => ({ id, listId: "l", title: id, completed: false, important: false, order: 0, createdAt: 0, dueDate }) as TodoTask;
    const snap = buildNowSnapshot({ dailyTasks: [running], todoTasks: [todo("a", "2026-12-19"), todo("b", "2026-12-21"), todo("c", "2026-12-24")], projects: [] }, "2026-12-21", now);
    expect(snap.summary).toMatchObject({ todoOverdue: 1, todoDueToday: 1, todoDueWithin7Days: 1, running: 1 });
    expect(snap.runningTask?.elapsedMinutes).toBe(6);
    expect(snap._notice).toContain("社外秘");
  });
});

describe("stripBlobs", () => {
  it("巨大なdata URLだけ省く", () => {
    expect(stripBlobs("x", "data:" + "a".repeat(3000))).toContain("添付データ省略");
    expect(stripBlobs("x", "data:short")).toBe("data:short");
  });
});
