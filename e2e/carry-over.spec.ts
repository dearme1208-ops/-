import { expect, test } from "@playwright/test";
import { jstDate, readAll, seed } from "./helpers";

type Daily = { id: string; date: string; status: string; name: string; carryOver?: boolean };
const base = { category: "営業", estimatedSeconds: 0, segments: [], accumulatedMs: 0, isSpontaneous: false, order: 0 };

test("🌟持ち越し: 昨日終わらなかった🌟の作業だけが今日に入り、完了済み・印なしは入らない", async ({ page }) => {
  await seed(page, {
    settings: { "today.taskViewTab": "pending" },
    stores: {
      dailyTasks: [
        { ...base, id: "a", date: jstDate(-1), name: "見積の回答", status: "pending", carryOver: true },
        { ...base, id: "b", date: jstDate(-1), name: "請求書発行", status: "done", carryOver: true },
        { ...base, id: "c", date: jstDate(-1), name: "雑務", status: "pending" },
      ],
    },
  });
  await expect.poll(async () => (await readAll<Daily>(page, "dailyTasks")).filter((t) => t.date === jstDate()).length).toBe(1);
  const today = (await readAll<Daily>(page, "dailyTasks")).filter((t) => t.date === jstDate());
  expect(today[0]).toMatchObject({ name: "見積の回答", status: "pending", carryOver: true });
  await expect(page.getByTestId("carryover-mark").first()).toBeVisible();
});
