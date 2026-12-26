"use client";

import { useSyncExternalStore } from "react";
import { db } from "./db";
import { AUTO_OPERATIONS_FILE, AUTO_SPEC_FILE, AUTO_SPEC_TEXT } from "./autoExportSpec";
import { AUTO_LIST_FILE, buildListMarkdown } from "./autoExportList";
import { loadSnapshot, loadSpec } from "@/components/ai/aiData";
import { todayStr } from "./time";
import {
  AUTO_EXPORT_ALL_FILE,
  AUTO_EXPORT_NOTICE,
  AUTO_EXPORT_NOW_FILE,
  buildNowSnapshot,
  derivedProjects,
  derivedTodos,
  stripBlobs,
} from "./autoExportData";

// 自動書き出し。選んだフォルダに、最新のデータを同じ名前のファイルで上書きし続ける。
// 別のブラウザや、そこにいるClaudeが、そのフォルダのファイルを読むだけで最新を見られるようにするため。
// クラウドには送らない(社外秘)。File System Access API(Chrome・Edge)を使う。
//
// ★状態オブジェクト(autoExportState)は、このファイルの一番上で宣言する。
//   DBの保存フックや起動処理から参照されるので、後ろに置くと未初期化のまま触って読み込みが失敗し、
//   データが消える恐れがある。

export type AutoExportStatus = "unsupported" | "off" | "on" | "paused" | "needsPermission" | "error";

export interface AutoExportSnapshot {
  status: AutoExportStatus;
  folderName: string;
  lastAt: number | null;
  error: string;
  busy: boolean;
}

export const autoExportState = {
  snap: { status: "off", folderName: "", lastAt: null, error: "", busy: false } as AutoExportSnapshot,
  handle: null as FileSystemDirectoryHandle | null,
  paused: false,
  permission: "granted" as "granted" | "needed",
  timer: null as ReturnType<typeof setTimeout> | null,
  running: false,
  dirty: false,
  inited: false,
  listeners: new Set<() => void>(),
};

const PAUSED_KEY = "autoExport.paused";
const LAST_KEY = "autoExport.lastAt";
const DEBOUNCE_MS = 4000;
const IDB_NAME = "koutei-autoexport";
const IDB_STORE = "kv";
const IDB_HANDLE_KEY = "dir";

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission(d: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(d: { mode: "readwrite" }): Promise<PermissionState>;
};

export function isAutoExportSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";
}

// ---- 状態の通知 ----
function publish(patch: Partial<AutoExportSnapshot>) {
  autoExportState.snap = { ...autoExportState.snap, ...patch };
  autoExportState.listeners.forEach((l) => l());
}

function recomputeStatus(error = "") {
  const s = autoExportState;
  let status: AutoExportStatus;
  if (!isAutoExportSupported()) status = "unsupported";
  else if (!s.handle) status = "off";
  else if (error) status = "error";
  else if (s.permission === "needed") status = "needsPermission";
  else if (s.paused) status = "paused";
  else status = "on";
  publish({ status, error, folderName: s.handle?.name ?? "" });
}

export function useAutoExport(): AutoExportSnapshot {
  return useSyncExternalStore(
    (cb) => {
      autoExportState.listeners.add(cb);
      return () => autoExportState.listeners.delete(cb);
    },
    () => autoExportState.snap,
    () => autoExportState.snap
  );
}

// ---- フォルダのハンドルの保存(IndexedDB。アプリ本体のDBとは別) ----
function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await openHandleDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(d.transaction(IDB_STORE, mode).objectStore(IDB_STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    d.close();
  }
}
const loadHandle = () => idb<FileSystemDirectoryHandle | undefined>("readonly", (s) => s.get(IDB_HANDLE_KEY));
const saveHandle = (h: FileSystemDirectoryHandle) => idb("readwrite", (s) => s.put(h, IDB_HANDLE_KEY));
const clearHandle = () => idb("readwrite", (s) => s.delete(IDB_HANDLE_KEY));

// ---- 書き出し ----
async function writeFile(dir: FileSystemDirectoryHandle, name: string, parts: string[]) {
  const fh = await dir.getFileHandle(name, { create: true });
  // createWritableは閉じた時にまとめて差し替わる(途中で失敗しても元のファイルは壊れない)
  const w = await fh.createWritable();
  try {
    for (const p of parts) await w.write(p);
    await w.close();
  } catch (e) {
    await w.abort().catch(() => {});
    throw e;
  }
}

/** 全データのファイルを、大きくなっても1つの文字列にせず区切って組み立てる */
async function buildAllParts(): Promise<string[]> {
  const today = todayStr();
  const now = Date.now();
  const names = db.tables.map((t) => t.name).filter((n) => n !== "weatherForecasts");
  const tables: Record<string, unknown[]> = {};
  for (const n of names) tables[n] = await db.table(n).toArray();
  const todos = (tables.todoTasks ?? []) as Parameters<typeof derivedTodos>[0];
  const projects = (tables.projects ?? []) as Parameters<typeof derivedProjects>[0];
  const head = { app: "koutei-hyo", kind: "all", exportedAt: new Date(now).toISOString(), today };
  const derived = { openTodos: derivedTodos(todos, today), openProjects: derivedProjects(projects, today) };
  const parts: string[] = [`${JSON.stringify(head).slice(0, -1)},"derived":${JSON.stringify(derived)},"tables":{`];
  Object.keys(tables).forEach((name, i) => {
    parts.push(`${i > 0 ? "," : ""}${JSON.stringify(name)}:[`);
    let chunk = "";
    tables[name].forEach((row, j) => {
      chunk += (j > 0 ? "," : "") + (JSON.stringify(row, stripBlobs) ?? "null");
      if (chunk.length >= 4_000_000) {
        parts.push(chunk);
        chunk = "";
      }
    });
    parts.push(chunk + "]");
  });
  parts.push(`},"_notice":${JSON.stringify(AUTO_EXPORT_NOTICE)}}`);
  return parts;
}

/** 書き出し本体。データが1件も無い時は何も書かない(空のファイルで正しいファイルを上書きしないため) */
async function exportNow(): Promise<"written" | "empty"> {
  const dir = autoExportState.handle;
  if (!dir) throw new Error("書き出し先のフォルダが選ばれていません");
  const [dailyTasks, todoTasks, projects, recordsCount, masterCount] = await Promise.all([
    db.dailyTasks.toArray(),
    db.todoTasks.toArray(),
    db.projects.toArray(),
    db.records.count(),
    db.masterTasks.count(),
  ]);
  if (dailyTasks.length + todoTasks.length + projects.length + recordsCount + masterCount === 0) return "empty";
  const now = Date.now();
  const nowSnap = buildNowSnapshot({ dailyTasks, todoTasks, projects }, todayStr(), now);
  // 指示に使うIDは、段階・サブタスクまで含むsnapshotに入れる。注意書きは末尾に置く
  const { _notice, ...body } = nowSnap;
  await writeFile(dir, AUTO_EXPORT_NOW_FILE, [JSON.stringify({ ...body, snapshot: await loadSnapshot(), _notice }, stripBlobs, 2)]);
  await writeFile(dir, AUTO_LIST_FILE, [buildListMarkdown(nowSnap, new Date(now))]);
  await writeFile(dir, AUTO_EXPORT_ALL_FILE, await buildAllParts());
  await writeFile(dir, AUTO_SPEC_FILE, [AUTO_SPEC_TEXT]);
  // 操作の一覧はアプリに同梱の仕様(public/progress-sync-spec.md)。読めない時は前のファイルのまま
  try {
    const note = "> この連携フォルダでは、指示は確認画面なしで自動反映されます。書き方は " + AUTO_SPEC_FILE + " が優先です。\n\n";
    await writeFile(dir, AUTO_OPERATIONS_FILE, [note, await loadSpec()]);
  } catch {
    /* 同梱の仕様が読めなくても、データの書き出しは続ける */
  }
  await db.settings.put({ key: LAST_KEY, value: String(now) });
  publish({ lastAt: now });
  return "written";
}

async function runExport(manual = false) {
  const s = autoExportState;
  if (!s.handle) return;
  if (s.running) {
    s.dirty = true; // 書いている最中にまた変わった: 終わってからもう一度書く
    return;
  }
  s.running = true;
  publish({ busy: true });
  try {
    // 許可が切れていたら書かない(ボタンから許可し直してもらう)
    const perm = await (s.handle as DirHandle).queryPermission({ mode: "readwrite" });
    if (perm !== "granted") {
      s.permission = "needed";
      recomputeStatus();
      return;
    }
    s.permission = "granted";
    await exportNow();
    recomputeStatus();
  } catch (e) {
    // 書き込みの失敗でアプリ本体の保存は止めない。状態の表示だけにする
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      s.permission = "needed";
      recomputeStatus();
    } else {
      recomputeStatus(e instanceof Error ? e.message : String(e));
    }
  } finally {
    s.running = false;
    publish({ busy: false });
    if (s.dirty && !s.paused && s.permission === "granted") {
      s.dirty = false;
      void runExport();
    } else if (!manual) {
      s.dirty = false;
    }
  }
}

function debounceMs(): number {
  const o = (globalThis as { __KOUTEI_EXPORT_DEBOUNCE_MS?: number }).__KOUTEI_EXPORT_DEBOUNCE_MS;
  return typeof o === "number" ? o : DEBOUNCE_MS;
}

/** データが保存されるたびに呼ぶ(DBの作成・更新・削除フックから)。4秒まとめて1回書く */
export function scheduleAutoExport() {
  const s = autoExportState;
  if (!s.inited || !s.handle || s.paused || s.permission !== "granted") return;
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    s.timer = null;
    void runExport();
  }, debounceMs());
}

// ---- 操作 ----
export async function chooseExportFolder(): Promise<void> {
  const picker = (window as unknown as { showDirectoryPicker: (o: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await picker.call(window, { mode: "readwrite" });
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") return; // 選ばずに閉じた
    recomputeStatus(e instanceof Error ? e.message : String(e));
    return;
  }
  const s = autoExportState;
  await saveHandle(dir);
  s.handle = dir;
  s.paused = false;
  s.permission = "granted";
  await db.settings.put({ key: PAUSED_KEY, value: "false" });
  recomputeStatus();
  await runExport(true); // 選んだらすぐ書く
}

export async function setAutoExportPaused(paused: boolean): Promise<void> {
  const s = autoExportState;
  s.paused = paused;
  if (paused && s.timer) {
    clearTimeout(s.timer);
    s.timer = null;
  }
  await db.settings.put({ key: PAUSED_KEY, value: String(paused) });
  recomputeStatus();
  if (!paused) await runExport(true); // オンに戻したらすぐ書く
}

export async function exportAutoNow(): Promise<void> {
  await runExport(true);
}

export async function restoreExportPermission(): Promise<void> {
  const s = autoExportState;
  if (!s.handle) return;
  try {
    const r = await (s.handle as DirHandle).requestPermission({ mode: "readwrite" });
    s.permission = r === "granted" ? "granted" : "needed";
  } catch (e) {
    recomputeStatus(e instanceof Error ? e.message : String(e));
    return;
  }
  recomputeStatus();
  if (s.permission === "granted" && !s.paused) await runExport(true);
}

export async function forgetExportFolder(): Promise<void> {
  const s = autoExportState;
  if (s.timer) clearTimeout(s.timer);
  s.timer = null;
  s.handle = null;
  s.dirty = false;
  await clearHandle().catch(() => {});
  publish({ lastAt: null });
  await db.settings.delete(LAST_KEY);
  recomputeStatus();
}

// ---- 起動 ----
const NO_EXPORT_TABLES = new Set(["settings", "weatherForecasts"]);
let hooksInstalled = false;

function installHooks() {
  if (hooksInstalled) return;
  hooksInstalled = true;
  // 保存の入口(DBの作成・更新・削除)で受ける。書き出しの失敗や例外が保存を止めないよう、中では何も投げない
  for (const table of db.tables) {
    if (NO_EXPORT_TABLES.has(table.name)) continue;
    const kick = () => {
      try {
        scheduleAutoExport();
      } catch {
        /* 書き出しの都合で保存を止めない */
      }
    };
    table.hook("creating", () => void kick());
    table.hook("updating", () => void kick());
    table.hook("deleting", () => void kick());
  }
}

export async function initAutoExport(): Promise<void> {
  const s = autoExportState;
  if (s.inited) return;
  installHooks();
  try {
    if (isAutoExportSupported()) {
      s.paused = (await db.settings.get(PAUSED_KEY))?.value === "true";
      const last = Number((await db.settings.get(LAST_KEY))?.value);
      if (Number.isFinite(last) && last > 0) publish({ lastAt: last });
      const h = (await loadHandle().catch(() => undefined)) ?? null;
      if (h) {
        s.handle = h;
        const perm = await (h as DirHandle).queryPermission({ mode: "readwrite" }).catch(() => "denied" as PermissionState);
        s.permission = perm === "granted" ? "granted" : "needed";
      }
    }
  } catch (e) {
    recomputeStatus(e instanceof Error ? e.message : String(e));
  }
  s.inited = true;
  recomputeStatus();
}
