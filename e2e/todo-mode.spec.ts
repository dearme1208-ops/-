import { expect, test } from "@playwright/test";
import { jstDate, readAll, seed } from "./helpers";

test("ToDoモード: 本日の先頭に期日の札つきで並び、ひと押しで予定に入る。色も変えられる", async ({ page }) => {
  await seed(page, {
    settings: { "theme.visualMode": "todo", "today.taskViewTab": "pending" },
    stores: {
      todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
      todoTasks: [
        { id: "t1", listId: "l1", title: "見積もり送付", completed: false, important: false, order: 0, createdAt: 0, dueDate: jstDate(-2) },
        { id: "t2", listId: "l1", title: "資料の整理", completed: false, important: false, order: 1, createdAt: 0, dueDate: jstDate(3) },
        { id: "t3", listId: "l1", title: "ずっと先", completed: false, important: false, order: 2, createdAt: 0, dueDate: jstDate(30) },
      ],
    },
  });
  const panel = page.getByTestId("todo-focus");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("2日超過")).toBeVisible();
  await expect(panel.getByText("あと3日")).toBeVisible();
  await expect(panel.getByText("ずっと先")).toHaveCount(0);
  await panel.getByRole("button", { name: "予定に入れる" }).first().click();
  await expect.poll(async () => (await readAll<{ todoTaskId?: string }>(page, "dailyTasks")).map((d) => d.todoTaskId)).toEqual(["t1"]);
  const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ink-rgb").trim());
  expect(ink).not.toBe("");
});
