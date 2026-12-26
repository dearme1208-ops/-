// 自動取り込み(指示ファイル)の読み取り。画面・DBに依存しない部分。
// 指示の中身は、アプリに元からある「進捗の更新」(koutei-progress-update。lib/progressSync.ts)をそのまま使う

export const AUTO_IMPORT_PREFIX = "koutei-inbox";
export const AUTO_IMPORT_RESULT_FILE = "koutei-inbox-result.json";

/** 指示ファイルの名前か。koutei-inbox.json、koutei-inbox-20261226-0900.json など。結果ファイルは除く */
export function isInboxFileName(name: string): boolean {
  return /^koutei-inbox(?!-result).*\.(json|txt|md)$/i.test(name);
}

/** 内容の指紋(同じファイルを二度反映しないため)。FNV-1a */
export function contentKey(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `f:${(h >>> 0).toString(16)}:${text.length}`;
}

/** AIが前後に文章や```を付けても読めるように、JSONの部分を取り出す。読めなければnull */
export function parseInboxJson(text: string): Record<string, unknown> | null {
  const t = text.replace(/^﻿/, "");
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1];
  const body = fenced ?? t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1);
  try {
    const v: unknown = JSON.parse(body);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** 指示ごとのid(任意)。同じidは、別のファイルに書いても二度反映しない */
export function opKey(op: unknown): string | null {
  const id = (op as { id?: unknown } | null)?.id;
  return typeof id === "string" && id ? `i:${id}` : null;
}
