"use client";

import { db } from "./db";
import { autoExportState } from "./autoExport";
import { MAIL_STATS_FILE, MAIL_STATS_KEY, parseMailStats } from "./mailStats";

// 連携フォルダの koutei-mail.json を読むだけの係。書き込み先は設定テーブルの1行だけで、
// ToDo・案件・実績には触らない。起動時・画面に戻った時・1分おきに見る。
// 読めない時(書きかけ・同期の途中)は、前に読めた数字を残して次の回で読み直す

let started = false;
let running = false;
let seen = "";

async function save(text: string): Promise<boolean> {
  if (!parseMailStats(text)) return false;
  // 中身が同じなら書かない(書くたびに自動書き出しが動くため)
  if ((await db.settings.get(MAIL_STATS_KEY))?.value !== text) await db.settings.put({ key: MAIL_STATS_KEY, value: text });
  return true;
}

export async function checkMailStats(): Promise<void> {
  const s = autoExportState;
  if (running || !s.handle || s.permission !== "granted") return;
  running = true;
  try {
    const file = await (await s.handle.getFileHandle(MAIL_STATS_FILE)).getFile();
    const signature = `${file.lastModified}:${file.size}`;
    if (signature !== seen && (await save(await file.text()))) seen = signature;
  } catch {
    // ファイルがまだ無い・一時的に読めない。アプリは止めない
  } finally {
    running = false;
  }
}

/** 連携フォルダを使えない端末(スマホなど)で、選んだファイルから読む */
export async function importMailStatsFile(file: File): Promise<boolean> {
  return save(await file.text());
}

export async function clearMailStats(): Promise<void> {
  seen = "";
  await db.settings.delete(MAIL_STATS_KEY);
}

export function startMailStats(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  setInterval(() => void checkMailStats(), 60_000);
  const wake = () => {
    if (document.visibilityState === "visible") void checkMailStats();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  // フォルダを選んだ直後・許可し直した直後にも読む
  let last = autoExportState.snap.status;
  autoExportState.listeners.add(() => {
    const now = autoExportState.snap.status;
    if (now !== last && now === "on") void checkMailStats();
    last = now;
  });
  void checkMailStats();
}
