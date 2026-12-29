import { expect, test, type Page } from "@playwright/test";
import { jstDate, readAll, seed } from "./helpers";

// タスクボードの表示(見るだけ)。フォルダはOPFSで代用する
const DIR = "board-test";
const iso = (ms: number) => new Date(ms).toISOString();
const board = (tasks: unknown[], at = Date.now()) => JSON.stringify({ app: "taskboard-export", version: 1, exportedAt: iso(at), tasks });
const task = (id: string, title: string, due: string, extra: object = {}) => ({ id, title, due, done: false, assignee: "石山", list: "石山", steps: [], ...extra });

async function write(page: Page, name: string, text: string) {
  await page.evaluate(
    async ({ dir, name, text }) => {
      const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true });
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      await w.write(text);
      await w.close();
    },
    { dir: DIR, name, text }
  );
}
async function exported(page: Page) {
  return page.evaluate(async (dir) => {
    const d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dir);
    const out: string[] = [];
    for (const n of ["koutei-now.json", "koutei-all.json", "koutei-一覧.md"]) out.push(await (await (await d.getFileHandle(n)).getFile()).text());
    return out.join("\n");
  }, DIR);
}
const tab = (page: Page, name: string) => page.locator(".tab-chip", { hasText: name }).first().click();
const seedData = {
  todoLists: [{ id: "l1", title: "仕事", order: 0, createdAt: 0 }],
  todoTasks: [{ id: "own", listId: "l1", title: "同じ 件名", completed: false, important: false, order: 0, createdAt: 0, dueDate: "2026-09-01" }],
};

test("タスクボード: 設定でオンにすると読むだけで表示し、工程表のデータは変わらない", async ({ page }) => {
  await page.addInitScript(
    ({ dir }) => {
      (window as unknown as { __KOUTEI_BOARD_INTERVAL_MS: number }).__KOUTEI_BOARD_INTERVAL_MS = 500;
      (window as unknown as { __KOUTEI_EXPORT_DEBOUNCE_MS: number }).__KOUTEI_EXPORT_DEBOUNCE_MS = 200;
      (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true });
    },
    { dir: DIR }
  );
  await seed(page, { stores: seedData });
  // 最初はオフ: ToDoタブに切り替えは出ない
  await tab(page, "ToDo");
  await expect(page.getByRole("button", { name: "タスクボード", exact: true })).toHaveCount(0);

  await tab(page, "AI連携");
  await page.getByRole("button", { name: "書き出し先のフォルダを選ぶ" }).click();
  await page.getByLabel("タスクボードを表示する").click();
  await expect(page.getByLabel("タスクボードを表示する")).toBeChecked();
  const before = JSON.stringify(await readAll(page, "todoTasks"));

  await tab(page, "ToDo");
  await page.getByRole("button", { name: "タスクボード", exact: true }).click();
  await expect(page.getByTestId("board-error")).toContainText("フォルダにありません");

  await write(
    page,
    "koutei-board.json",
    board([
      task("1", "同じ件名", jstDate(-2), { ball: "小山さん", ballSince: jstDate(-5), ballUntil: jstDate(-1) }),
      task("2", "<b>太字ではない</b>", jstDate(), { assignee: "", note: "メモ1\nメモ2", steps: [{ id: "a", title: "手順A", done: true }, { id: "b", title: "手順B", done: false }] }),
      task("3", "終わった分", jstDate(-1), { done: true, doneAt: iso(Date.now()) }),
    ])
  );
  const view = page.getByTestId("board-view");
  await expect(view.getByTestId("board-time")).toContainText("全3件: 未完了2・完了1");
  await expect(view.getByText("<b>太字ではない</b>")).toBeVisible();
  await expect(view.getByText("手順 1/2")).toBeVisible();
  await expect(view.getByTestId("board-ball")).toHaveCount(1);
  await expect(view.getByTestId("board-ball")).toContainText("返事待ち：小山さん・5日経過");
  await expect(view.getByTestId("board-ball")).toContainText("過ぎています");
  await expect(view.getByText("終わった分")).toHaveCount(0); // 完了はたたむ
  await view.getByRole("button", { name: "工程表にも同じ件名あり" }).click();
  await expect(view.getByText(/工程表のToDoの期限/)).toBeVisible();
  await view.getByText("<b>太字ではない</b>").click();
  await expect(view.getByText("手順A")).toBeVisible();
  await view.getByLabel("担当なしも表示").click();
  await expect(view.getByText("<b>太字ではない</b>")).toHaveCount(0);
  await view.getByLabel("担当なしも表示").click();

  // 壊れたファイルは、前の内容を残して理由を出す
  await write(page, "koutei-board.json", "{");
  await expect(page.getByTestId("board-error")).toContainText("前に読めた内容");
  await expect(view.getByText("同じ件名", { exact: true })).toBeVisible();
  // 古い内容には注意を出す
  await write(page, "koutei-board.json", board([task("1", "古い分", "")], Date.now() - 3600_000));
  await expect(view.getByText("古い可能性があります")).toBeVisible();

  // 工程表のデータと書き出しには混ざらない。ファイルは書き換えない
  expect(JSON.stringify(await readAll(page, "todoTasks"))).toBe(before);
  await expect.poll(() => exported(page).catch(() => "")).toContain("同じ 件名");
  expect(await exported(page)).not.toContain("古い分");
});

test("タスクボード: フォルダを選べない端末では、ファイルを選んで読み込む", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
  await seed(page, { settings: { "board.enabled": "true" } });
  await tab(page, "ToDo");
  await page.getByRole("button", { name: "タスクボード", exact: true }).click();
  await page.getByTestId("board-file").setInputFiles({ name: "koutei-board.json", mimeType: "application/json", buffer: Buffer.from(board([task("1", "携帯で読んだ分", jstDate())])) });
  await expect(page.getByTestId("board-view").getByText("携帯で読んだ分")).toBeVisible();
  expect(await readAll(page, "todoTasks")).toHaveLength(0);
});
