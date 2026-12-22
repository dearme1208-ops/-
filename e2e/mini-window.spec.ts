import { expect, test } from "@playwright/test";
import { jstDate, readAll, seed } from "./helpers";

// ドキュメントPiPが使えるブラウザでだけ確かめる(使えない環境ではボタン自体が出ない)
test("ミニ表示: ボタンから小さな窓を開き、ToDoの件数と計測中の作業が出る", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, {
    stores: {
      todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
      todoTasks: [
        { id: "t1", listId: "l1", title: "超過A", completed: false, important: false, order: 0, createdAt: 0, dueDate: jstDate(-2) },
        { id: "t2", listId: "l1", title: "超過B", completed: false, important: false, order: 1, createdAt: 0, dueDate: jstDate(-1) },
        { id: "t3", listId: "l1", title: "今日", completed: false, important: false, order: 2, createdAt: 0, dueDate: jstDate() },
      ],
      dailyTasks: [
        { id: "d1", date: jstDate(), order: 0, category: "営業", name: "見積作成", estimatedSeconds: 0, status: "running", segments: [{ start: Date.now() - 65000 }], accumulatedMs: 0, isSpontaneous: false },
      ],
    },
  });
  const btn = page.getByRole("button", { name: /ミニ表示/ });
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  test.skip(!supported, "このブラウザはドキュメントPiPに未対応");
  await btn.click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { documentPictureInPicture: { window: unknown } }).documentPictureInPicture.window)).toBe(true);
  const text = await page.evaluate(() => (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window.document.body.innerText);
  expect(text).toContain("見積作成");

  // 窓の中のボタン(別ウィンドウの文書なのでページ内スクリプトで押す)から、一時停止・終了ができる
  const clickInMini = (id: string) =>
    page.evaluate((tid) => {
      const w = (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window;
      (w.document.querySelector(`[data-testid=${tid}]`) as HTMLElement).click();
    }, id);
  await clickInMini("mini-pause");
  await expect.poll(async () => (await readAll<{ status: string }>(page, "dailyTasks"))[0].status).toBe("paused");
});

test("ミニ表示: 窓の「終了」で計測中の作業が完了になる", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed(page, {
    stores: {
      dailyTasks: [
        { id: "d1", date: jstDate(), order: 0, category: "営業", name: "見積作成", estimatedSeconds: 0, status: "running", segments: [{ start: Date.now() - 65000 }], accumulatedMs: 0, isSpontaneous: false },
      ],
    },
  });
  const supported = await page.evaluate(() => "documentPictureInPicture" in window);
  test.skip(!supported, "このブラウザはドキュメントPiPに未対応");
  await page.getByRole("button", { name: /ミニ表示/ }).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { documentPictureInPicture: { window: unknown } }).documentPictureInPicture.window)).toBe(true);
  await page.evaluate(() => {
    const w = (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window;
    (w.document.querySelector("[data-testid=mini-finish]") as HTMLElement).click();
  });
  await expect.poll(async () => (await readAll<{ status: string }>(page, "dailyTasks"))[0].status).toBe("done");
});
