"use client";

import { useSyncExternalStore } from "react";
import { db } from "./db";
import { autoExportState } from "./autoExport";
import { BOARD_FILE, parseBoard, type Board } from "./boardData";

// タスクボードの内容は、画面を開いている間だけここ(メモリ)に持つ。工程表のDBには保存しない。
// ファイルは読むだけ(書かない・消さない・名前を変えない)

export const BOARD_ENABLED_KEY = "board.enabled"; // 設定。既定はオフ
export const BOARD_UNASSIGNED_KEY = "board.showUnassigned"; // 担当なしを表示(既定はオン)
const INTERVAL_MS = 2 * 60_000;

export interface BoardState {
  board: Board | null;
  error: string;
}

let state: BoardState = { board: null, error: "" };
const listeners = new Set<() => void>();
let started = false;

function set(next: BoardState) {
  state = next;
  listeners.forEach((l) => l());
}

export function useBoard(): BoardState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state
  );
}

/** 読めた時だけ中身を入れ替える。読めない時は前の内容を残して理由を出す */
function accept(text: string) {
  const r = parseBoard(text);
  set(r.ok ? { board: r.board, error: "" } : { board: state.board, error: r.reason });
}

async function enabled(): Promise<boolean> {
  return (await db.settings.get(BOARD_ENABLED_KEY))?.value === "true";
}

/** 連携フォルダの koutei-board.json を読み直す */
export async function refreshBoard(): Promise<void> {
  try {
    if (!(await enabled())) {
      if (state.board || state.error) set({ board: null, error: "" });
      return;
    }
    const s = autoExportState;
    if (!s.handle) return; // 携帯など: 手で選んで読み込む
    if (s.permission !== "granted") {
      set({ board: state.board, error: "連携フォルダの許可が切れています（AI連携タブで許可してください）" });
      return;
    }
    let text: string;
    try {
      text = await (await (await s.handle.getFileHandle(BOARD_FILE)).getFile()).text();
    } catch (e) {
      const missing = (e as { name?: string })?.name === "NotFoundError";
      set({ board: state.board, error: missing ? `${BOARD_FILE} がフォルダにありません` : `${BOARD_FILE} を読めません` });
      return;
    }
    accept(text);
  } catch {
    // 読み込みの失敗で、ほかの機能は止めない
  }
}

/** 携帯など: 利用者が選んだファイルを読む */
export async function loadBoardFile(file: File): Promise<void> {
  try {
    accept(await file.text());
  } catch {
    set({ board: state.board, error: "選んだファイルを読めません" });
  }
}

/** 起動時・画面に戻った時・2分おきに読み直す */
export function startBoardSync(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const o = (globalThis as { __KOUTEI_BOARD_INTERVAL_MS?: number }).__KOUTEI_BOARD_INTERVAL_MS;
  setInterval(() => void refreshBoard(), typeof o === "number" ? o : INTERVAL_MS);
  const wake = () => {
    if (document.visibilityState === "visible") void refreshBoard();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("focus", wake);
  let last = autoExportState.snap.folderName + autoExportState.snap.status;
  autoExportState.listeners.add(() => {
    const now = autoExportState.snap.folderName + autoExportState.snap.status;
    if (now !== last) void refreshBoard();
    last = now;
  });
  void refreshBoard();
}
