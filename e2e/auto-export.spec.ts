import { expect, test, type Page } from "@playwright/test";
import { seed } from "./helpers";

// 自動書き出し。実物のフォルダ選択ダイアログは自動化できないので、OPFS(navigator.storage.getDirectory())の
// フォルダを「選んだフォルダ」の代わりに返す。書き出し待ちの4秒は、テストでは0.3秒に縮める
const DIR = "export-test";
const todoBase = { completed: false, important: false, order: 0, createdAt: 0 };

async function readExported(page: Page, file = "koutei-now.json"): Promise<string | null> {
  return page.evaluate(
    async ({ dir, file }) => {
      try {
        const root = await navigator.storage.getDirectory();
        const d = await root.getDirectoryHandle(dir);
        return await (await (await d.getFileHandle(file)).getFile()).text();
      } catch {
        return null;
      }
    },
    { dir: DIR, file }
  );
}

async function addTodo(page: Page, title: string) {
  await page.locator(".tab-chip", { hasText: "ToDo" }).first().click();
  await page.getByRole("button", { name: "仕事" }).first().click();
  const quick = page.getByLabel("すばやく追加");
  await quick.fill(title);
  await quick.press("Enter");
}

async function openPanel(page: Page) {
  await page.locator(".tab-chip", { hasText: "設定" }).first().click();
  await page.locator("button[aria-pressed]", { hasText: "💾 データ" }).click();
  const panel = page.getByTestId("auto-export");
  await expect(panel).toBeVisible();
  return panel;
}

test("自動書き出し: 選ぶとすぐ書かれ、編集で変わり、開き直しても続き、停止中は書かず、やめると書かない", async ({ page }) => {
  await page.addInitScript(
    ({ dir }) => {
      (window as unknown as { __KOUTEI_EXPORT_DEBOUNCE_MS: number }).__KOUTEI_EXPORT_DEBOUNCE_MS = 300;
      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(dir, { create: true });
      };
    },
    { dir: DIR }
  );
  await page.goto("/");
  await page.evaluate(async (dir) => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(dir, { recursive: true }).catch(() => {});
    // 前のテストが残した「選んだフォルダ」の控えも消す
    await new Promise<void>((res) => {
      const r = indexedDB.deleteDatabase("koutei-autoexport");
      r.onsuccess = r.onerror = r.onblocked = () => res();
    });
  }, DIR);
  await seed(page, {
    stores: {
      todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
      todoTasks: [{ ...todoBase, id: "t0", listId: "l1", title: "最初のToDo" }],
    },
  });

  // 最初はオフ。選ぶとオンになり、すぐ2つのファイルが書かれる
  let panel = await openPanel(page);
  await expect(page.getByTestId("auto-export-status")).toContainText("オフ");
  await expect(panel.getByText("自動で書き出すブラウザは1つに決めてください")).toBeVisible();
  await expect(panel.getByText("書き出したファイルは社外秘です")).toBeVisible();
  await panel.getByRole("button", { name: "書き出し先のフォルダを選ぶ" }).click();
  await expect.poll(() => readExported(page)).toContain("最初のToDo");
  const now = JSON.parse((await readExported(page))!);
  expect(now.summary).toBeTruthy();
  expect(now._notice).toContain("社外秘");
  const all = JSON.parse((await readExported(page, "koutei-all.json"))!);
  expect(all.tables.todoTasks).toHaveLength(1);
  expect(all._notice).toContain("社外秘");
  await expect(page.getByTestId("auto-export-status")).toContainText("オン");

  // 編集すると中身が変わる(同じファイル名で上書き)
  await addTodo(page, "追加した件名");
  await expect.poll(() => readExported(page)).toContain("追加した件名");

  // 開き直しても続く
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelector(".tab-chip") !== null);
  panel = await openPanel(page);
  await expect(page.getByTestId("auto-export-status")).toContainText("オン");
  await addTodo(page, "開き直したあと");
  await expect.poll(() => readExported(page)).toContain("開き直したあと");

  // 一時停止中は書かない
  panel = await openPanel(page);
  await panel.getByRole("button", { name: "オフにする（一時停止）" }).click();
  await expect(page.getByTestId("auto-export-status")).toContainText("一時停止中");
  await addTodo(page, "停止中の件名");
  await page.waitForTimeout(1500);
  expect(await readExported(page)).not.toContain("停止中の件名");

  // オンに戻すと書く
  panel = await openPanel(page);
  await panel.getByRole("button", { name: "オンにする" }).click();
  await expect.poll(() => readExported(page)).toContain("停止中の件名");

  // フォルダの設定を消す(確認あり)と、その後は書かない
  await panel.getByRole("button", { name: "フォルダの設定を消す" }).click();
  await page.getByRole("button", { name: "設定を消す", exact: true }).click();
  await expect(page.getByTestId("auto-export-status")).toContainText("オフ");
  await addTodo(page, "やめたあと");
  await page.waitForTimeout(1500);
  expect(await readExported(page)).not.toContain("やめたあと");
});

test("自動書き出し: データが0件のときは書かない(空で正しいファイルを上書きしない)", async ({ page }) => {
  await page.addInitScript(
    ({ dir }) => {
      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => {
        const root = await navigator.storage.getDirectory();
        return root.getDirectoryHandle(dir, { create: true });
      };
    },
    { dir: DIR + "-empty" }
  );
  await seed(page, {});
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "書き出し先のフォルダを選ぶ" }).click();
  await expect(page.getByTestId("auto-export-status")).toContainText("オン");
  await page.waitForTimeout(1000);
  const text = await page.evaluate(async (dir) => {
    try {
      const root = await navigator.storage.getDirectory();
      const d = await root.getDirectoryHandle(dir);
      return await (await (await d.getFileHandle("koutei-now.json")).getFile()).text();
    } catch {
      return null;
    }
  }, DIR + "-empty");
  expect(text).toBeNull();
});
