import { expect, test } from "@playwright/test";
import { MASTER, dailyTask, jstAt, jstDate, readAll, seed } from "./helpers";

// 森の新しい形「灯りの書記」(home.layout = akari)。本日の作業の実行中が
// いま・灯りの下書き・つぎ の一頁になり、下書き(記録のない時間・朝の段取り)をひと押しで確かめられること、
// 起動時の「期日が近いTodo」の窓は出ず段取りの下書きに任せること、
// モード選択で「今の森」に戻すと一頁が消えて今までの表示に戻ること、を確かめる

type Daily = { id: string; date: string; status: string; todoTaskId?: string };

const AKARI = { "theme.visualMode": "home", "home.layout": "akari", "todo.reminderEnabled": "true" };

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: jstAt("10:00") });
});

test("灯りの書記: 下書きが並び、段取りの下書きを確かめると今日の予定に入る。今の森に戻すと一頁は消える", async ({ page }) => {
  await seed(page, {
    settings: AKARI,
    stores: {
      masterTasks: [MASTER],
      dailyTasks: [
        // 計測中の作業(いま)
        dailyTask({ id: "r1", date: jstDate(), order: 0, status: "running", segments: [{ start: jstAt("09:30") }], startedAt: jstAt("09:30") }),
        // 仮計測の時間(何をしていたか未入力) 9:00〜9:30
        dailyTask({
          id: "p1",
          date: jstDate(),
          order: 9,
          category: "未分類",
          name: "仮計測中",
          masterTaskId: undefined,
          status: "paused",
          isProvisional: true,
          segments: [{ start: jstAt("09:00"), end: jstAt("09:30") }],
          accumulatedMs: 30 * 60_000,
          startedAt: jstAt("09:00"),
        }),
      ],
      todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
      todoTasks: [{ id: "t1", listId: "l1", title: "見積もり送付", completed: false, important: false, order: 0, createdAt: 0, dueDate: jstDate(-2) }],
    },
  });

  await expect(page.locator("html")).toHaveAttribute("data-home-layout", "akari");
  // 期日の近いToDoの窓は開かない(段取りの下書きに任せる)
  await expect(page.getByText("期日が近いTodoがあります")).toHaveCount(0);

  // いま: 計測中の作業
  await expect(page.getByTestId("akari-now")).toContainText("資料作成");

  const tray = page.getByTestId("akari-tray");
  await expect(tray).toBeVisible();
  await expect(tray.locator('[data-testid="akari-draft"][data-kind="gap"]')).toHaveCount(1);
  const plan = tray.locator('[data-testid="akari-draft"][data-kind="plan"]');
  await expect(plan).toHaveCount(1);
  await expect(plan).toContainText("見積もり送付");
  await expect(plan.getByLabel("「見積もり送付」を今日の予定に入れる")).toBeChecked();

  await plan.getByRole("button", { name: /今日の予定に入れる/ }).click();
  await expect
    .poll(async () => (await readAll<Daily>(page, "dailyTasks")).find((t) => t.todoTaskId === "t1"))
    .toMatchObject({ status: "pending", date: jstDate() });
  // 確かめた下書きは下がり、元に戻す付きの知らせが出る
  await expect(plan).toHaveCount(0);
  await expect(page.getByText("1件を今日の予定に入れました")).toBeVisible();

  // モード選択で「今の森」に戻す
  await page.locator(".tab-chip", { hasText: "モード選択" }).first().click();
  await page.getByTestId("home-layout-setting").getByRole("radio", { name: "今の森" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-home-layout", "classic");
  await page.locator(".tab-chip", { hasText: "本日" }).first().click();
  await expect(page.getByTestId("akari-tray")).toHaveCount(0);
  // 今までの実行中の表示(作業カード)に戻っている
  await expect(page.getByText("資料作成").first()).toBeVisible();
});
