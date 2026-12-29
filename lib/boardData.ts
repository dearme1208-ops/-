import { daysBetweenDateStrs } from "./time";

// 部内タスクボードの書き出し(koutei-board.json)の読み取りと並べ方。画面・DBに依存しない部分。
// このデータは見るだけで、工程表のToDoや案件には取り込まない

export const BOARD_FILE = "koutei-board.json";
export const BOARD_STALE_MS = 30 * 60_000;

export interface BoardTask {
  id: string;
  title: string;
  due: string;
  doDate: string;
  done: boolean;
  doneAt: string | null;
  important: boolean;
  list: string;
  assignee: string;
  customer: string;
  repeat: string;
  note: string;
  /** 「やり取り」の今の状態。今ボールを持っている人(自分／客先名／〇〇さん)。無ければ空 */
  ball: string;
  /** その人の番になった日 */
  ballSince: string;
  /** 返事の期限 */
  ballUntil: string;
  steps: { id: string; title: string; done: boolean }[];
}

export interface Board {
  exportedAt: string;
  tasks: BoardTask[];
  /** idや件名が無くて表示できなかった件数 */
  skipped: number;
}

export type BoardParse = { ok: true; board: Board } | { ok: false; reason: string };

const str = (v: unknown) => (typeof v === "string" ? v : "");
const date = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : "");

export function parseBoard(text: string): BoardParse {
  let root: Record<string, unknown>;
  try {
    root = JSON.parse(text.replace(/^﻿/, "")) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "ファイルが壊れているか、書きかけで読めません" };
  }
  if (!root || root.app !== "taskboard-export") return { ok: false, reason: "タスクボードの書き出しファイルではありません(app)" };
  if (root.version !== 1) return { ok: false, reason: `対応していない版です(version: ${String(root.version)})` };
  if (!Array.isArray(root.tasks) || Number.isNaN(Date.parse(str(root.exportedAt)))) {
    return { ok: false, reason: "中身の形が違います(tasks・exportedAt)" };
  }
  const tasks: BoardTask[] = [];
  let skipped = 0;
  for (const raw of root.tasks as Record<string, unknown>[]) {
    if (!raw || !str(raw.id) || !str(raw.title)) {
      skipped++;
      continue;
    }
    tasks.push({
      id: str(raw.id),
      title: str(raw.title),
      due: date(raw.due),
      doDate: date(raw.doDate),
      done: raw.done === true,
      doneAt: str(raw.doneAt) || null,
      important: raw.important === true,
      list: str(raw.list),
      assignee: str(raw.assignee),
      customer: str(raw.customer),
      repeat: str(raw.repeat),
      note: str(raw.note),
      ball: str(raw.ball),
      ballSince: date(raw.ballSince),
      ballUntil: date(raw.ballUntil),
      steps: Array.isArray(raw.steps)
        ? (raw.steps as Record<string, unknown>[]).map((s, i) => ({ id: str(s?.id) || String(i), title: str(s?.title), done: s?.done === true }))
        : [],
    });
  }
  return { ok: true, board: { exportedAt: str(root.exportedAt), tasks, skipped } };
}

export type BoardGroupKey = "overdue" | "today" | "week" | "later" | "none" | "done";

export const BOARD_GROUPS: { key: BoardGroupKey; label: string }[] = [
  { key: "overdue", label: "期限切れ" },
  { key: "today", label: "今日" },
  { key: "week", label: "今週" },
  { key: "later", label: "それ以降" },
  { key: "none", label: "期限なし" },
  { key: "done", label: "完了（直近7日）" },
];

/** その週の日曜日(月曜始まり) */
function endOfWeek(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return d.toISOString().slice(0, 10);
}

export function boardGroupOf(t: BoardTask, today: string): BoardGroupKey {
  if (t.done) return "done";
  if (!t.due) return "none";
  if (t.due < today) return "overdue";
  if (t.due === today) return "today";
  return t.due <= endOfWeek(today) ? "week" : "later";
}

export function groupBoard(tasks: BoardTask[], today: string): Record<BoardGroupKey, BoardTask[]> {
  const out: Record<BoardGroupKey, BoardTask[]> = { overdue: [], today: [], week: [], later: [], none: [], done: [] };
  for (const t of tasks) out[boardGroupOf(t, today)].push(t);
  for (const k of ["overdue", "today", "week", "later"] as const) out[k].sort((a, b) => a.due.localeCompare(b.due));
  out.done.sort((a, b) => (b.doneAt ?? "").localeCompare(a.doneAt ?? ""));
  return out;
}

/** 同じ件名かを見るための形。全角・半角と空白の違いだけを無視する */
export function titleKey(title: string): string {
  return title.normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export interface BallLabel {
  mine: boolean;
  text: string;
  /** 返事の期限を過ぎている */
  late: boolean;
}

/** 行の先頭に出す「誰の番で、何日経過か」。やり取りが無い行はnull */
export function ballLabel(t: Pick<BoardTask, "ball" | "ballSince" | "ballUntil">, today: string): BallLabel | null {
  if (!t.ball) return null;
  const mine = t.ball === "自分";
  const days = t.ballSince ? daysBetweenDateStrs(t.ballSince, today) : null;
  const parts = [mine ? "自分の番" : `返事待ち：${t.ball}`];
  if (days !== null && days >= 0) parts.push(days === 0 ? "今日から" : `${days}日経過`);
  return { mine, text: parts.join("・"), late: !!t.ballUntil && t.ballUntil < today };
}
