import { beforeEach, describe, expect, it } from "vitest";
import { db } from "./db";
import { addTodosToToday, undoAddTodosToToday } from "./todoToday";
import type { TodoTask } from "./types";

const TODAY = "2026-12-15";
const todo = (id: string, extra: Partial<TodoTask> = {}): TodoTask => ({
  id,
  listId: "l",
  title: `ToDo ${id}`,
  completed: false,
  important: false,
  order: 0,
  createdAt: 0,
  dueDate: "2026-12-10",
  ...extra,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("addTodosToToday", () => {
  it("選んだToDoを予定として順に入れ、ToDoと案件(親の案件も)に紐づける", async () => {
    await db.todoTasks.bulkAdd([todo("p", { projectId: "pr1" }), todo("a"), todo("s", { parentTaskId: "p" })]);
    await db.dailyTasks.add({ id: "x", date: TODAY, order: 0, masterTaskId: "m", category: "c", name: "n", status: "pending", segments: [], accumulatedMs: 0, estimatedSeconds: 0, isSpontaneous: false });
    const { added, skipped } = await addTodosToToday(
      [
        { task: (await db.todoTasks.get("a"))!, category: "総務", workName: "ToDo a" },
        { task: (await db.todoTasks.get("s"))!, category: "総務", workName: "ToDo s" },
      ],
      TODAY
    );
    expect(skipped).toBe(0);
    expect(added.map((t) => [t.todoTaskId, t.order, t.status, t.projectId])).toEqual([
      ["a", 1, "pending", undefined],
      ["s", 2, "pending", "pr1"],
    ]);
    expect(await db.masterTasks.count()).toBe(2);
  });

  it("今日すでに入れてあるToDoと、同じ一括の中の重複は入れない", async () => {
    await db.todoTasks.bulkAdd([todo("a"), todo("b")]);
    const a = (await db.todoTasks.get("a"))!;
    await addTodosToToday([{ task: a, category: "総務", workName: "A" }], TODAY);
    const r = await addTodosToToday(
      [
        { task: a, category: "総務", workName: "A" },
        { task: (await db.todoTasks.get("b"))!, category: "総務", workName: "B" },
        { task: (await db.todoTasks.get("b"))!, category: "総務", workName: "B" },
      ],
      TODAY
    );
    expect(r.added.map((t) => t.todoTaskId)).toEqual(["b"]);
    expect(r.skipped).toBe(2);
    expect(await db.dailyTasks.count()).toBe(2);
  });

  it("取り消しは、まだ手を付けていない予定だけを消す", async () => {
    await db.todoTasks.bulkAdd([todo("a"), todo("b")]);
    const { added } = await addTodosToToday(
      [
        { task: (await db.todoTasks.get("a"))!, category: "総務", workName: "A" },
        { task: (await db.todoTasks.get("b"))!, category: "総務", workName: "B" },
      ],
      TODAY
    );
    await db.dailyTasks.update(added[1].id, { status: "running", segments: [{ start: 1 }] });
    expect(await undoAddTodosToToday(added.map((t) => t.id))).toBe(1);
    expect((await db.dailyTasks.toArray()).map((t) => t.todoTaskId)).toEqual(["b"]);
  });
});
