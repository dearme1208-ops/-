import { describe, expect, it } from "vitest";
import { countOverdueExceptRecurring, groupOverdueTodos } from "./overdueGroups";
import type { TodoTask } from "./types";

const todo = (id: string, extra: Partial<TodoTask> = {}): TodoTask => ({
  id,
  listId: "l",
  title: id,
  important: false,
  completed: false,
  order: 0,
  createdAt: 0,
  dueDate: "2026-12-21",
  ...extra,
});

const parent = todo("parent", { recurrence: { type: "daily" } as TodoTask["recurrence"] });
const tasks = [
  todo("wait", { tag: "客先確認中" }),
  parent,
  todo("mine"),
  todo("child", { parentTaskId: "parent", tag: "客先確認中" }),
  todo("hold", { tag: "保留" }),
  todo("mine2", { tag: "対応中" }),
];
const parentById = new Map(tasks.map((t) => [t.id, t]));

describe("期限切れを誰の番かで分ける(groupOverdueTodos)", () => {
  it("定期(親が定期のサブタスクも含む)・返事待ち・保留・自分の番に、元の並びのまま分ける", () => {
    const groups = groupOverdueTodos(tasks, { parentById, tagOf: (t) => t.tag, waitingTags: ["社内確認中", "客先確認中"] });
    expect(groups.map((g) => [g.key, g.tasks.map((t) => t.id)])).toEqual([
      ["mine", ["mine", "mine2"]],
      ["waiting", ["wait"]],
      ["hold", ["hold"]],
      ["recurring", ["parent", "child"]],
    ]);
  });

  it("タブの件数は、定期の押し忘れを除く", () => {
    expect(countOverdueExceptRecurring(tasks, parentById)).toBe(4);
  });
});
