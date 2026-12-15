import { expect, test } from "@playwright/test";
import { jstDate, readAll, seed } from "./helpers";

// 本日の作業の予定タブから、期限切れのToDoをチェックで選んで、まとめて予定に入れる
type Daily = { id: string; date: string; status: string; name: string; category: string; todoTaskId?: string };

test("予定タブの「期限切れのToDoを予定に入れる」で、チェックしたToDoだけが予定に入り、元に戻すで消える", async ({ page }) => {
  await seed(page, {
    settings: { "today.taskViewTab": "pending" },
    stores: {
      todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
      todoTasks: [
        { id: "t1", listId: "l1", title: "見積もり送付", completed: false, important: false, order: 0, createdAt: 0, dueDate: jstDate(-3), category: "営業" },
        { id: "t2", listId: "l1", title: "請求書の確認", completed: false, important: false, order: 1, createdAt: 0, dueDate: jstDate(-1) },
        { id: "t3", listId: "l1", title: "資料の整理", completed: false, important: false, order: 2, createdAt: 0, dueDate: jstDate(-2) },
        { id: "t4", listId: "l1", title: "今日の締め", completed: false, important: false, order: 3, createdAt: 0, dueDate: jstDate() },
      ],
    },
  });
  await page.getByTestId("add-overdue-todos").click();
  const dialog = page.getByTestId("bulk-add-today");
  await expect(dialog).toBeVisible();
  // 期限切れの3件だけが並ぶ(本日期限は出さない)
  await expect(dialog.getByText("見積もり送付")).toBeVisible();
  await expect(dialog.getByText("今日の締め")).toHaveCount(0);
  await expect(dialog.getByText("3日超過")).toBeVisible();
  const confirm = dialog.getByRole("button", { name: /件を予定に入れる$/ });
  await expect(confirm).toBeDisabled();

  await dialog.getByLabel("「見積もり送付」を選ぶ").check();
  await dialog.getByLabel("「請求書の確認」を選ぶ").check();
  // 区分の初期値: 分類があればそれ、無ければ「ToDo」
  await expect(dialog.getByLabel("「見積もり送付」の区分")).toHaveValue("営業");
  await expect(dialog.getByLabel("「請求書の確認」の区分")).toHaveValue("ToDo");
  await expect(confirm).toHaveText("選択した2件を予定に入れる");
  await confirm.click();

  await expect.poll(async () => (await readAll<Daily>(page, "dailyTasks")).length).toBe(2);
  const tasks = await readAll<Daily>(page, "dailyTasks");
  expect(tasks.map((t) => [t.todoTaskId, t.status, t.date, t.category]).sort()).toEqual([
    ["t1", "pending", jstDate(), "営業"],
    ["t2", "pending", jstDate(), "ToDo"],
  ]);

  // もう一度開くと、入れたものは選べない
  await page.getByTestId("add-overdue-todos").click();
  await expect(dialog.getByLabel("「見積もり送付」を選ぶ")).toBeDisabled();
  await dialog.getByRole("button", { name: "やめる" }).click();

  await page.getByRole("button", { name: "元に戻す" }).first().click();
  await expect.poll(async () => (await readAll<Daily>(page, "dailyTasks")).length).toBe(0);
});
