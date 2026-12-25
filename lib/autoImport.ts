"use client";

import { db, uid } from "./db";
import { todayStr } from "./time";
import { showUndoToast } from "./toast";
import { completeTodoWithUndo } from "./progressActions";
import { autoExportState } from "./autoExport";
import { AUTO_IMPORT_FILE, AUTO_IMPORT_RESULT_FILE, parseInbox, type ImportOp, type ImportFields } from "./autoImportData";
import type { TodoTask } from "./types";

// 自動取り込み。自動書き出しで選んだフォルダに koutei-inbox.json があれば、アプリを開いている間
// (起動時・画面に戻った時・1分おき)に読み、指示を反映する。削除の指示は無い(勝手に消さない)。
// 反映した指示のidは覚えて、同じ指示は二度取り込まない

const PROCESSED_KEY = "autoImport.processed";
export const IMPORT_ENABLED_KEY = "autoImport.enabled";
export const IMPORT_LAST_KEY = "autoImport.last"; // "時刻|件数"
const INTERVAL_MS = 60_000;
const PROCESSED_MAX = 3000;

type Result = { id: string; status: "applied" | "skipped" | "error"; message: string; todoId?: string };

let running = false;
let seenSignature = "";
let started = false;

/** これから処理するidを、二重に取らないようにまとめて確保する(別のタブが同時に見ても一度だけ) */
async function claim(ids: string[]): Promise<Set<string>> {
  return db.transaction("rw", db.settings, async () => {
    let done: string[] = [];
    try {
      done = JSON.parse((await db.settings.get(PROCESSED_KEY))?.value ?? "[]");
    } catch {
      done = [];
    }
    const have = new Set(done);
    const fresh = [...new Set(ids)].filter((id) => !have.has(id));
    if (fresh.length > 0) await db.settings.put({ key: PROCESSED_KEY, value: JSON.stringify([...done, ...fresh].slice(-PROCESSED_MAX)) });
    return new Set(fresh);
  });
}

function fieldPatch(op: ImportFields): Partial<TodoTask> {
  const patch: Partial<TodoTask> = {};
  if (op.title !== undefined) patch.title = op.title.trim();
  for (const k of ["dueDate", "tag", "category", "customer"] as const) {
    if (op[k] !== undefined) patch[k] = op[k] ?? undefined;
  }
  if (op.important !== undefined) patch.important = op.important;
  return patch;
}

async function addTodo(op: Extract<ImportOp, { type: "add" }>): Promise<{ result: Result; undo: () => Promise<void> }> {
  const lists = await db.todoLists.orderBy("order").toArray();
  let listId = op.list ? lists.find((l) => l.title === op.list)?.id : undefined;
  const parent = op.parentId ? await db.todoTasks.get(op.parentId) : undefined;
  if (op.parentId && !parent) return { result: { id: op.id, status: "error", message: "parentIdのToDoがありません" }, undo: async () => {} };
  if (parent) listId = parent.listId;
  if (!listId) {
    if (op.list || lists.length === 0) {
      listId = uid();
      await db.todoLists.add({ id: listId, title: op.list || "仕事", order: lists.length, createdAt: Date.now() });
    } else listId = lists[0].id;
  }
  const siblings = await db.todoTasks.where("listId").equals(listId).toArray();
  const task: TodoTask = {
    id: uid(),
    listId,
    ...(parent ? { parentTaskId: parent.id } : {}),
    title: op.title.trim(),
    completed: false,
    important: false,
    order: siblings.reduce((m, t) => Math.max(m, t.order + 1), 0),
    createdAt: Date.now(),
    ...(op.notes ? { notes: op.notes } : {}),
    ...fieldPatch(op),
  };
  await db.todoTasks.add(task);
  return {
    result: { id: op.id, status: "applied", message: `追加: ${task.title}`, todoId: task.id },
    undo: async () => {
      const cur = await db.todoTasks.get(task.id);
      // そのあと手を加えたものは残す
      if (cur && !cur.completed && cur.title === task.title && cur.dueDate === task.dueDate) await db.todoTasks.delete(task.id);
    },
  };
}

async function updateTodo(op: Extract<ImportOp, { type: "update" }>): Promise<{ result: Result; undo: () => Promise<void> }> {
  const before = await db.todoTasks.get(op.todoId);
  if (!before) return { result: { id: op.id, status: "error", message: "todoIdのToDoがありません" }, undo: async () => {} };
  const patch = fieldPatch(op);
  if (op.appendNote) patch.notes = before.notes ? `${before.notes}\n${op.appendNote}` : op.appendNote;
  if (Object.keys(patch).length === 0) return { result: { id: op.id, status: "skipped", message: "変更する項目がありません" }, undo: async () => {} };
  await db.todoTasks.update(before.id, patch);
  const keys = Object.keys(patch) as (keyof TodoTask)[];
  return {
    result: { id: op.id, status: "applied", message: `変更: ${before.title}`, todoId: before.id },
    undo: async () => {
      const cur = await db.todoTasks.get(before.id);
      if (!cur || keys.some((k) => cur[k] !== patch[k])) return;
      await db.todoTasks.update(before.id, Object.fromEntries(keys.map((k) => [k, before[k]])) as Partial<TodoTask>);
    },
  };
}

async function completeTodo(op: Extract<ImportOp, { type: "complete" }>): Promise<{ result: Result; undo: () => Promise<void> }> {
  const task = await db.todoTasks.get(op.todoId);
  if (!task) return { result: { id: op.id, status: "error", message: "todoIdのToDoがありません" }, undo: async () => {} };
  const done = await completeTodoWithUndo(task, todayStr());
  if (!done) return { result: { id: op.id, status: "skipped", message: "すでに完了しています" }, undo: async () => {} };
  return { result: { id: op.id, status: "applied", message: done.message, todoId: task.id }, undo: done.undo };
}

async function writeResult(dir: FileSystemDirectoryHandle, results: Result[]) {
  const fh = await dir.getFileHandle(AUTO_IMPORT_RESULT_FILE, { create: true });
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ processedAt: new Date().toISOString(), results }, null, 2));
  await w.close();
}

/** 指示ファイルを一度確認する。反映した件数を返す。失敗してもアプリは止めない */
export async function checkInbox(force = false): Promise<number> {
  const s = autoExportState;
  if (running || !s.handle || s.paused || s.permission !== "granted") return 0;
  if ((await db.settings.get(IMPORT_ENABLED_KEY))?.value === "false") return 0;
  running = true;
  try {
    let file: File;
    try {
      file = await (await s.handle.getFileHandle(AUTO_IMPORT_FILE)).getFile();
    } catch {
      return 0; // まだ置かれていない
    }
    const signature = `${file.lastModified}:${file.size}`;
    if (!force && signature === seenSignature) return 0;
    const parsed = parseInbox(await file.text());
    if (!parsed) return 0; // 書きかけ・形式違い。次の回で読み直す
    const fresh = await claim([...parsed.invalid.map((x) => x.id), ...parsed.ops.map((x) => x.id)]);
    seenSignature = signature;
    if (fresh.size === 0) return 0;

    const results: Result[] = [];
    const undos: (() => Promise<void>)[] = [];
    for (const x of parsed.invalid) if (fresh.has(x.id)) results.push({ id: x.id, status: "error", message: x.reason });
    for (const op of parsed.ops) {
      if (!fresh.has(op.id)) continue;
      fresh.delete(op.id); // ファイル内の同じidは1回だけ
      try {
        const r = op.type === "add" ? await addTodo(op) : op.type === "update" ? await updateTodo(op) : await completeTodo(op);
        results.push(r.result);
        if (r.result.status === "applied") undos.push(r.undo);
      } catch (e) {
        results.push({ id: op.id, status: "error", message: e instanceof Error ? e.message : String(e) });
      }
    }
    await writeResult(s.handle, results).catch(() => {});
    const applied = undos.length;
    const failed = results.filter((r) => r.status === "error").length;
    await db.settings.put({ key: IMPORT_LAST_KEY, value: `${Date.now()}|${applied}|${failed}` });
    if (applied > 0) {
      showUndoToast(
        `指示ファイルから${applied}件取り込みました${failed ? `（失敗${failed}件）` : ""}`,
        () => void (async () => {
          for (const u of undos.reverse()) await u();
        })(),
        15_000
      );
    } else if (failed > 0) {
      showUndoToast(`指示ファイルの${failed}件は取り込めませんでした（${AUTO_IMPORT_RESULT_FILE}を確認）`);
    }
    return applied;
  } catch {
    return 0;
  } finally {
    running = false;
  }
}

/** 起動時・画面に戻った時・1分おきに確認する。フォルダを選んだ直後やオンに戻した直後にも */
export function startAutoImport(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const o = (globalThis as { __KOUTEI_IMPORT_INTERVAL_MS?: number }).__KOUTEI_IMPORT_INTERVAL_MS;
  setInterval(() => void checkInbox(), typeof o === "number" ? o : INTERVAL_MS);
  const wake = () => {
    if (document.visibilityState === "visible") void checkInbox();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  let last = autoExportState.snap.status;
  autoExportState.listeners.add(() => {
    const now = autoExportState.snap.status;
    if (now !== last && now === "on") {
      seenSignature = "";
      void checkInbox();
    }
    last = now;
  });
  void checkInbox();
}
