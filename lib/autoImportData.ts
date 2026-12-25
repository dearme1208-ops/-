// 自動取り込み(指示ファイル)の読み取りと検査。画面・DBに依存しない部分

export const AUTO_IMPORT_FILE = "koutei-inbox.json";
export const AUTO_IMPORT_RESULT_FILE = "koutei-inbox-result.json";

export type ImportFields = {
  title?: string;
  dueDate?: string | null; // nullは期日を消す
  tag?: string | null;
  category?: string | null;
  customer?: string | null;
  important?: boolean;
};

export type ImportOp =
  | ({ id: string; type: "add"; title: string; list?: string; parentId?: string; notes?: string } & ImportFields)
  | ({ id: string; type: "update"; todoId: string; appendNote?: string } & ImportFields)
  | { id: string; type: "complete"; todoId: string };

export type InvalidOp = { id: string; reason: string };

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function checkFields(o: Record<string, unknown>): string | null {
  if (o.title !== undefined && (typeof o.title !== "string" || !o.title.trim())) return "titleが空か文字列ではありません";
  if (o.dueDate !== undefined && o.dueDate !== null && !(typeof o.dueDate === "string" && isValidDate(o.dueDate)))
    return "dueDateはYYYY-MM-DDかnullにしてください";
  for (const k of ["tag", "category", "customer"]) {
    if (o[k] !== undefined && o[k] !== null && typeof o[k] !== "string") return `${k}は文字列かnullにしてください`;
  }
  if (o.important !== undefined && typeof o.important !== "boolean") return "importantはtrue/falseにしてください";
  for (const k of ["notes", "appendNote", "list", "parentId"]) {
    if (o[k] !== undefined && typeof o[k] !== "string") return `${k}は文字列にしてください`;
  }
  return null;
}

/** ファイル全体がJSONとして読めない(書きかけ等)ときはnull。個々の誤りはinvalidに分ける */
export function parseInbox(text: string): { ops: ImportOp[]; invalid: InvalidOp[] } | null {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return null;
  }
  const list = Array.isArray(data) ? data : (data as { operations?: unknown } | null)?.operations;
  if (!Array.isArray(list)) return null;
  const ops: ImportOp[] = [];
  const invalid: InvalidOp[] = [];
  for (const raw of list) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const id = typeof o.id === "string" ? o.id : "";
    if (!id) {
      continue; // idが無いと二重取り込みを防げないので扱わない
    }
    const bad = (reason: string) => invalid.push({ id, reason });
    const err = checkFields(o);
    if (err) bad(err);
    else if (o.type === "add") {
      if (typeof o.title !== "string") bad("addにはtitleが必要です");
      else ops.push(o as unknown as ImportOp);
    } else if (o.type === "update" || o.type === "complete") {
      if (typeof o.todoId !== "string" || !o.todoId) bad("todoIdが必要です");
      else ops.push(o as unknown as ImportOp);
    } else bad("typeはadd・update・completeのいずれかにしてください");
  }
  return { ops, invalid };
}
