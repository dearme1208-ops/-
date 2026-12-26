"use client";

import { db } from "./db";
import { showUndoToast } from "@/lib/toast";
import { applyProgressPlan, planProgressUpdate } from "./progressSync";
import { loadPlanState } from "@/components/ai/aiData";
import { autoExportState } from "./autoExport";
import { AUTO_IMPORT_RESULT_FILE, contentKey, isInboxFileName, opKey, parseInboxJson } from "./autoImportData";

// 自動取り込み。自動書き出しで選んだフォルダに指示ファイル(koutei-inbox*.json)があれば、
// アプリを開いている間(起動時・画面に戻った時・1分おき)に読み、承認なしで反映する。
// 指示の形はアプリの「進捗の更新」と同じで、削除の指示は無い(勝手に消さない)。
// 反映したファイルと指示のidは覚えて、二度反映しない

const PROCESSED_KEY = "autoImport.processed";
export const IMPORT_ENABLED_KEY = "autoImport.enabled";
export const IMPORT_LAST_KEY = "autoImport.last"; // "時刻|件数|失敗"
const INTERVAL_MS = 60_000;
const PROCESSED_MAX = 3000;
const RESULT_MAX = 300;
// 読めないファイルは、同期の途中かもしれないので、この時間が経ってから誤りとして知らせる
const BROKEN_AFTER_MS = 10 * 60_000;

type Result = { file: string; status: "applied" | "error"; message: string; at: string };

let running = false;
const seen = new Map<string, string>(); // ファイル名 -> 前に見た時の更新時刻と大きさ
let started = false;

/** これから処理する分を、二重に取らないようにまとめて確保する(別のタブが同時に見ても一度だけ) */
async function claim(keys: string[]): Promise<Set<string>> {
  return db.transaction("rw", db.settings, async () => {
    let done: string[] = [];
    try {
      done = JSON.parse((await db.settings.get(PROCESSED_KEY))?.value ?? "[]");
    } catch {
      done = [];
    }
    const have = new Set(done);
    const fresh = [...new Set(keys)].filter((k) => !have.has(k));
    if (fresh.length > 0) await db.settings.put({ key: PROCESSED_KEY, value: JSON.stringify([...done, ...fresh].slice(-PROCESSED_MAX)) });
    return new Set(fresh);
  });
}

async function listInbox(dir: FileSystemDirectoryHandle): Promise<File[]> {
  const files: File[] = [];
  const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
  for await (const [name, handle] of entries) {
    if (handle.kind !== "file" || !isInboxFileName(name)) continue;
    files.push(await (handle as FileSystemFileHandle).getFile());
  }
  return files.sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name));
}

async function writeResults(dir: FileSystemDirectoryHandle, added: Result[]) {
  const fh = await dir.getFileHandle(AUTO_IMPORT_RESULT_FILE, { create: true });
  let previous: Result[] = [];
  try {
    previous = JSON.parse(await (await fh.getFile()).text()).results ?? [];
  } catch {
    previous = [];
  }
  const w = await fh.createWritable();
  await w.write(JSON.stringify({ updatedAt: new Date().toISOString(), results: [...previous, ...added].slice(-RESULT_MAX) }, null, 2));
  await w.close();
}

async function processFile(file: File, results: Result[], undos: (() => Promise<void>)[]): Promise<number> {
  const at = new Date().toISOString();
  const report = (status: Result["status"], message: string) => results.push({ file: file.name, status, message, at });
  const signature = `${file.lastModified}:${file.size}`;
  if (seen.get(file.name) === signature) return 0;
  const text = await file.text();
  const key = contentKey(text);
  const root = parseInboxJson(text);
  if (!root) {
    if (Date.now() - file.lastModified < BROKEN_AFTER_MS) return 0; // 書きかけ・同期の途中。次の回で読み直す
    seen.set(file.name, signature);
    if (!(await claim([key])).size) return 0;
    report("error", "JSONとして読めません");
    return 0;
  }
  seen.set(file.name, signature);
  if (!(await claim([key])).size) return 0;

  const operations = Array.isArray(root.operations) ? (root.operations as unknown[]) : [];
  const fresh = await claim(operations.map(opKey).filter((k): k is string => !!k));
  const targets = operations.filter((o) => {
    const k = opKey(o);
    if (!k) return true;
    const ok = fresh.has(k);
    fresh.delete(k); // 同じファイル内の同じidは1回だけ
    return ok;
  });
  if (operations.length > 0 && targets.length === 0) return 0;

  const plan = planProgressUpdate({ ...root, operations: Array.isArray(root.operations) ? targets : root.operations }, await loadPlanState());
  if (plan.fatal) {
    report("error", plan.fatal);
    return 0;
  }
  for (const o of plan.operations) {
    if (o.ok) report("applied", [o.summary, ...o.warnings].join(" / "));
    else report("error", `${o.summary}: ${o.error}`);
  }
  const count = plan.operations.filter((o) => o.ok).length;
  if (count > 0) undos.push(await applyProgressPlan(plan));
  return count;
}

/** 指示ファイルを一度確認する。反映した件数を返す。失敗してもアプリは止めない */
export async function checkInbox(force = false): Promise<number> {
  const s = autoExportState;
  if (running || !s.handle || s.paused || s.permission !== "granted") return 0;
  running = true;
  try {
    if ((await db.settings.get(IMPORT_ENABLED_KEY))?.value === "false") return 0;
    if (force) seen.clear();
    const results: Result[] = [];
    const undos: (() => Promise<void>)[] = [];
    let applied = 0;
    for (const file of await listInbox(s.handle)) {
      try {
        applied += await processFile(file, results, undos);
      } catch (e) {
        results.push({ file: file.name, status: "error", message: e instanceof Error ? e.message : String(e), at: new Date().toISOString() });
      }
    }
    if (results.length === 0) return 0;
    await writeResults(s.handle, results).catch(() => {});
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
    if (now !== last && now === "on") void checkInbox(true);
    last = now;
  });
  void checkInbox();
}
