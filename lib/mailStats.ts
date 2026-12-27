// メールの記録(送信件数・文字数)の読み取りと計算。
// 数字は、会社PCが数えて連携フォルダに置く koutei-mail.json から読む。
// ★このリポジトリは公開なので、件数・お客様名をコードに書かないこと(すべてファイルから受け取る)

export const MAIL_STATS_FILE = "koutei-mail.json";
export const MAIL_STATS_KEY = "mailStats.data";
export const MAIL_STATS_FORMAT = "koutei-mail-stats";

export interface MailMonth {
  ym: string; // "2026-12"
  sent: number;
  chars: number;
  out: number; // 社外
  in: number; // 社内
}
export interface MailYear {
  sent: number;
  chars: number;
  days: number; // 1通でも送った日
  replies: number;
}
export interface MailCustomer {
  name: string;
  recv: Record<string, number>; // 年度 -> 通
  sent: Record<string, number>;
}
export interface MailStats {
  through: string; // この日までの分を数えた
  updatedAt: string; // 数えた時刻(ISO)
  today: { date: string; sent: number; chars: number; replies: number } | null;
  months: MailMonth[]; // 古い順
  years: Record<string, MailYear>;
  customers: MailCustomer[];
  excluded: number;
  closedDays: string[]; // 会社の休み(土日を除く)。止まっているかの判定で数えない
}
export type MailMeasure = "sent" | "chars";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function yearCounts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObj(v)) for (const [k, n] of Object.entries(v)) if (/^\d{4}$/.test(k)) out[k] = num(n);
  return out;
}

/** ファイルの中身を読む。書きかけ・形の違うものは null(前の数字を残すため、例外は投げない) */
export function parseMailStats(text: string): MailStats | null {
  let root: unknown;
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!isObj(root) || root.format !== MAIL_STATS_FORMAT) return null;
  if (typeof root.through !== "string" || !DATE.test(root.through)) return null;
  if (typeof root.updatedAt !== "string" || Number.isNaN(Date.parse(root.updatedAt))) return null;
  if (!Array.isArray(root.months) || !isObj(root.years)) return null;
  const months = root.months
    .filter((m): m is Record<string, unknown> => isObj(m) && typeof m.ym === "string" && /^\d{4}-\d{2}$/.test(m.ym))
    .map((m) => ({ ym: m.ym as string, sent: num(m.sent), chars: num(m.chars), out: num(m.out), in: num(m.in) }))
    .sort((a, b) => a.ym.localeCompare(b.ym));
  const years: Record<string, MailYear> = {};
  for (const [k, y] of Object.entries(root.years)) {
    if (/^\d{4}$/.test(k) && isObj(y)) years[k] = { sent: num(y.sent), chars: num(y.chars), days: num(y.days), replies: num(y.replies) };
  }
  if (months.length === 0 || Object.keys(years).length === 0) return null;
  const t = root.today;
  return {
    through: root.through,
    updatedAt: root.updatedAt,
    today: isObj(t) && typeof t.date === "string" ? { date: t.date, sent: num(t.sent), chars: num(t.chars), replies: num(t.replies) } : null,
    months,
    years,
    customers: (Array.isArray(root.customers) ? root.customers : [])
      .filter((c): c is Record<string, unknown> => isObj(c) && typeof c.name === "string")
      .map((c) => ({ name: c.name as string, recv: yearCounts(c.recv), sent: yearCounts(c.sent) })),
    excluded: num(root.excluded),
    closedDays: (Array.isArray(root.closedDays) ? root.closedDays : []).filter((d): d is string => typeof d === "string" && DATE.test(d)),
  };
}

/** 4月始まりの年度 */
export function mailFiscalYear(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return String(m < 4 ? y - 1 : y);
}

export const mailYearKeys = (s: MailStats): string[] => Object.keys(s.years).sort();

/** 多い月の順(同数なら古い月が先) */
export function topMonths(s: MailStats, k: MailMeasure, n = 3): MailMonth[] {
  return [...s.months].sort((a, b) => b[k] - a[k] || a.ym.localeCompare(b.ym)).slice(0, n);
}

export interface MailCustomerRow {
  name: string;
  sent: number;
  recv: number;
}
export function customerRows(s: MailStats, years: string[]): MailCustomerRow[] {
  const sum = (o: Record<string, number>) => years.reduce((a, y) => a + (o[y] ?? 0), 0);
  return s.customers
    .map((c) => ({ name: c.name, sent: sum(c.sent), recv: sum(c.recv) }))
    .filter((c) => c.sent + c.recv > 0)
    .sort((a, b) => b.sent + b.recv - a.sent - a.recv);
}

const n = (v: number) => v.toLocaleString("ja-JP");

/** 励みの一言。数字から事実として言える時だけ1つ返す。言えることが無い時は null */
export function mailCheer(s: MailStats): { title: string; detail: string } | null {
  const now = s.months[s.months.length - 1];
  const past = s.months.slice(0, -1);
  if (past.length > 0) {
    const best = Math.max(...past.map((m) => m.sent));
    if (now.sent > best) {
      return { title: `${Number(now.ym.slice(5))}月の件数が、これまでで一番多くなりました。`, detail: `${n(now.sent)}通。それまでの最高は${n(best)}通でした。` };
    }
  }
  const ys = mailYearKeys(s);
  const cur = s.years[ys[ys.length - 1]];
  const prev = s.years[ys[ys.length - 2]];
  if (!prev || prev.sent === 0) return null;
  if (cur.sent > prev.sent) {
    return { title: "今年度の件数が、昨年度の1年分を超えました。", detail: `昨年度 ${n(prev.sent)}通、今年度 ${n(cur.sent)}通。` };
  }
  if (cur.chars > prev.chars) {
    const left = prev.sent - cur.sent;
    return {
      title: "文字数が、昨年度の1年分を超えました。",
      detail: `昨年度 ${n(prev.chars)}字、今年度 ${n(cur.chars)}字。件数は昨年度の${n(prev.sent)}通${left > 0 ? `まで、あと${n(left)}通です。` : "に並びました。"}`,
    };
  }
  return null;
}

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** 最後に数えた日の翌日から昨日までの、土日と会社の休みを除いた日数 */
export function workdaysSinceUpdate(s: MailStats, today: string): number {
  const d = new Date(s.updatedAt);
  d.setHours(12, 0, 0, 0);
  const closed = new Set(s.closedDays);
  let count = 0;
  for (let i = 0; i < 400; i++) {
    d.setDate(d.getDate() + 1);
    const key = localDate(d);
    if (key >= today) break;
    if (d.getDay() !== 0 && d.getDay() !== 6 && !closed.has(key)) count++;
  }
  return count;
}
/** この営業日数だけ丸ごと更新が無ければ、止まっていると知らせる */
export const MAIL_STALE_WORKDAYS = 2;
