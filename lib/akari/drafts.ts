import { DEFAULT_WAITING_NUDGE_DAYS, DEFAULT_WAITING_TAGS, waitingInfo } from "../changeTracking";
import { closeSegmentsAt } from "../provisionalSplit";
import { DEFAULT_WORK_END, DEFAULT_WORK_START } from "../settings";
import { daysBetweenDateStrs, formatClock, shiftDateStr } from "../time";
import { todoLabel } from "../todoLabel";
import type { BreakRange, DailyTask, MasterTask, TodoTask, WorkRecord } from "../types";
import type { AkariDraft, AkariDraftKind, AkariFeedback, ForgotStopDraft, GapDraft, PlanDraft } from "./types";

// 「灯りの書記」第1段: 端末の履歴だけを使う決まりごとで、下書き(記録のない時間・止め忘れ・朝の段取り)を作る。
// データを書き換えない純粋な計算なので、画面では live query の結果から useMemo で作り直してよい。
// 確定は lib/akari/apply.ts、確定・却下の記録は lib/akari/feedback.ts。
//
// 決まりごと(数値は下の定数):
//  - 止め忘れ(forgotStop): 計測中の作業(仮計測は除く)の今の区間が max(いつもの所要時間×2, 60分) を超え、
//    最後の操作(lastActivityAt。渡された時だけ)から20分以上たっている。
//    終わっていたと思われる時刻 = max(区間の開始+いつもの所要時間, 最後の操作)。今より後・区間の開始より前にはしない。
//    いつもの所要時間 = 作業マスタの想定時間 → 実績の中央値(直近10件) → 作業の想定時間 の順。
//  - 記録のない時間(gap):
//    (1) 今日の仮計測で、計った時間が5分以上のもの
//    (2) 今日の作業(と今日の実績)の区間と区間の間で、定時内(休憩を除く)・今より前の、15分以上どの作業も計っていない時間
//    割り当て先の案: その間に完了したToDo → その作業(ToDoの実績・作業から作業マスタを探す)、
//    無ければ過去4週間の同じ曜日・同じ時間帯(間の真ん中±45分)に、2日以上記録している作業マスタのうち最も多いもの。
//  - 朝の段取り(plan): 正午より前か、今日の予定(未着手の作業)がまだ無い時だけ。今日の作業にまだ入っていない
//    未完了のToDoから、期日切れ(古い順)→本日期日→返事待ちで催促の目安を過ぎたもの、を最大5件。
//    「近く期日が来るもの」(soon): 期日の近いToDoの知らせ(TodoReminderModal と同じ effectiveDueDate・
//    todo.reminderDaysBefore 日以内)のうち明日以降が期日のもの(期日切れ・本日は上の段取りで扱う)。最大5件・既定は印なし。
//    起動時の窓の代わりなので、時間帯の条件は付けない(段取りの候補が無くても、これだけで下書きを出す)。
//  - 却下した下書き(feedback.dismissed に今日の日付で入っているid)は、その日はもう出さない。
//  - 控える: ある種類の却下が3回以上で、確定の2倍より多い時(isKindSuppressed)
//      gap        … 時間は出すが、割り当て先の案(推測)は付けない
//      forgotStop … 1日1件まで(今日すでに1件却下していれば出さない)
//      plan       … 今日の予定がまだ無い時だけ出す(午前中でも予定があれば出さない)

const MIN = 60_000;
export const PROVISIONAL_GAP_MIN_MS = 5 * MIN;
export const UNTRACKED_GAP_MIN_MS = 15 * MIN;
export const FORGOT_STOP_MIN_MS = 60 * MIN;
export const FORGOT_STOP_IDLE_MS = 20 * MIN;
export const HISTORY_WINDOW_MS = 45 * MIN;
export const HISTORY_DAYS = 28;
export const HISTORY_MIN_DAYS = 2;
export const PLAN_MAX_ITEMS = 5;
export const PLAN_UNTIL_HOUR = 12;

export interface AkariDraftInput {
  now: number;
  /** 今日の日付 YYYY-MM-DD */
  today: string;
  /** 今日の作業(他の日の作業が混ざっていても今日の分だけを見る) */
  dailyTasks: DailyTask[];
  /** 実績(過去4週間ほどあれば足りる) */
  records: WorkRecord[];
  todos: TodoTask[];
  masters: MasterTask[];
  feedback: AkariFeedback;
  /** 利用者が最後にアプリを操作した時刻。無ければ止め忘れは計測の長さだけで判断する */
  lastActivityAt?: number;
  /** 案件id → 案件名(ToDoの区分の既定値に使う) */
  projectTitleById?: Map<string, string>;
  /** 定時。省略時は DEFAULT_WORK_START / DEFAULT_WORK_END */
  workStart?: string;
  workEnd?: string;
  /** 休憩時間(空白から除く) */
  breaks?: BreakRange[];
  /** 返事待ちの設定。省略時は既定値(lib/changeTracking.ts) */
  waiting?: { tags: string[]; nudgeDays: number };
  /** 期日の近いToDoの知らせ(todo.reminderEnabled / todo.reminderDaysBefore)。省略・null は知らせない */
  dueSoon?: { daysBefore: number } | null;
}

/** 却下が続いている種類か(却下3回以上、かつ確定の2倍より多い) */
export function isKindSuppressed(fb: AkariFeedback, kind: AkariDraftKind): boolean {
  const r = fb.rejected[kind] ?? 0;
  const a = fb.accepted[kind] ?? 0;
  return r >= 3 && r > 2 * a;
}

export function computeAkariDrafts(input: AkariDraftInput): AkariDraft[] {
  const { today, feedback } = input;
  const todays = input.dailyTasks.filter((t) => t.date === today);
  const dismissed = (id: string) => feedback.dismissed[id] === today;

  let forgot = forgotStopDrafts(input, todays).filter((d) => !dismissed(d.id));
  if (isKindSuppressed(feedback, "forgotStop")) {
    const already = Object.entries(feedback.dismissed).some(([id, d]) => d === today && id.startsWith("forgotStop:"));
    forgot = already ? [] : forgot.slice(0, 1);
  }

  const gapGuess = !isKindSuppressed(feedback, "gap");
  const gaps = [...provisionalGaps(input, todays), ...untrackedGaps(input, todays)]
    .filter((g) => !dismissed(g.id))
    .sort((a, b) => a.start - b.start)
    .map((g): GapDraft => {
      if (!gapGuess) return g;
      const suggestion = suggestForSpan(input, g.start, g.end);
      return suggestion ? { ...g, suggestion } : g;
    });

  const out: AkariDraft[] = [...forgot, ...gaps];
  const plan = planDraft(input, todays);
  if (plan && !dismissed(plan.id)) out.push(plan);
  return out;
}

// ---- 止め忘れ ----

function median(xs: number[]): number | undefined {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** いつもの所要時間(秒)。作業マスタの想定時間 → 実績の中央値(直近10件) → 作業の想定時間 */
export function typicalSeconds(task: DailyTask, masters: MasterTask[], records: WorkRecord[]): number | undefined {
  const master = task.masterTaskId ? masters.find((m) => m.id === task.masterTaskId) : undefined;
  if (master && master.estimatedSeconds > 0) return master.estimatedSeconds;
  const same = records
    .filter((r) => r.seconds > 0 && !r.excludedFromStats)
    .filter((r) => (task.masterTaskId ? r.masterTaskId === task.masterTaskId : r.category === task.category && r.name === task.name))
    .sort((a, b) => b.endedAt - a.endedAt)
    .slice(0, 10);
  const med = median(same.map((r) => r.seconds));
  if (med && med > 0) return Math.round(med);
  if (task.hasPlan !== false && task.estimatedSeconds > 0) return task.estimatedSeconds;
  return undefined;
}

/** 「40分」「1時間30分」 */
export function formatMinutesJp(ms: number): string {
  const total = Math.max(1, Math.round(ms / MIN));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

function forgotStopDrafts(input: AkariDraftInput, todays: DailyTask[]): ForgotStopDraft[] {
  const { now, lastActivityAt } = input;
  const out: ForgotStopDraft[] = [];
  for (const t of todays) {
    if (t.status !== "running" || t.isProvisional) continue;
    const open = [...t.segments].reverse().find((s) => s.end === undefined);
    if (!open) continue;
    const typical = typicalSeconds(t, input.masters, input.records);
    const typicalMs = typical !== undefined ? typical * 1000 : undefined;
    const threshold = Math.max(typicalMs !== undefined ? 2 * typicalMs : 0, FORGOT_STOP_MIN_MS);
    const elapsed = now - open.start;
    if (elapsed <= threshold) continue;
    if (lastActivityAt !== undefined && now - lastActivityAt <= FORGOT_STOP_IDLE_MS) continue;
    const candidates = [typicalMs !== undefined ? open.start + typicalMs : undefined, lastActivityAt].filter(
      (v): v is number => v !== undefined
    );
    if (candidates.length === 0) continue;
    const endAt = Math.max(open.start, Math.min(now, Math.max(...candidates)));
    // 区間の始まりと同じ(手掛かりが区間より前の操作だけ)なら、案として意味がない
    if (endAt - open.start < MIN) continue;
    const parts = [
      typicalMs !== undefined ? `いつもは約${formatMinutesJp(typicalMs)}の作業です` : `計測が${formatMinutesJp(elapsed)}続いています`,
      lastActivityAt !== undefined ? `最後に操作したのは${formatClock(lastActivityAt)}です` : undefined,
    ].filter(Boolean);
    out.push({
      kind: "forgotStop",
      id: `forgotStop:${t.id}:${open.start}`,
      taskId: t.id,
      taskLabel: `${t.category} / ${t.name}`,
      endAt,
      reason: parts.join("。"),
    });
  }
  return out;
}

// ---- 記録のない時間 ----

function provisionalGaps(input: AkariDraftInput, todays: DailyTask[]): GapDraft[] {
  const out: GapDraft[] = [];
  for (const p of todays) {
    if (!p.isProvisional || p.status === "done") continue;
    const segs = closeSegmentsAt(p.segments, input.now);
    const total = segs.reduce((s, x) => s + (x.end! - x.start), 0);
    if (segs.length === 0 || total < PROVISIONAL_GAP_MIN_MS) continue;
    out.push({ kind: "gap", id: `gap:${p.id}`, start: segs[0].start, end: segs[segs.length - 1].end!, provisionalTaskId: p.id });
  }
  return out;
}

function hmOn(date: string, hm: string): number {
  return new Date(`${date}T${hm.padStart(5, "0")}:00`).getTime();
}

export type Span = { start: number; end: number };

function mergeSpans(list: Span[]): Span[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

function subtractSpans(pieces: Span[], remove: Span[]): Span[] {
  let rest = pieces;
  for (const r of remove) {
    rest = rest.flatMap((p) => {
      if (r.end <= p.start || r.start >= p.end) return [p];
      const keep: Span[] = [];
      if (r.start > p.start) keep.push({ start: p.start, end: r.start });
      if (r.end < p.end) keep.push({ start: r.end, end: p.end });
      return keep;
    });
  }
  return rest;
}

/**
 * 実績が記録している時間帯。区間(segments)があればそれ、無ければ startedAt〜endedAt が秒数とほぼ同じ長さの時だけ
 * (合算・編集で区間を失った実績は、どこを記録したか分からないので数えない)。
 * 本日の作業を通らずに足した実績(実績編集の「過去の実績を追加」= lib/tasks.ts addManualRecord など)の時間を、
 * 記録のない時間として出し直さないために使う
 */
export function recordSpans(r: WorkRecord): Span[] {
  if (r.segments?.length) return r.segments.filter((s) => s.end !== undefined && s.end > s.start).map((s) => ({ start: s.start, end: s.end! }));
  if (r.endedAt > r.startedAt && r.endedAt - r.startedAt <= r.seconds * 1000 + MIN) return [{ start: r.startedAt, end: r.endedAt }];
  return [];
}

function untrackedGaps(input: AkariDraftInput, todays: DailyTask[]): GapDraft[] {
  const { now, today } = input;
  const covered = mergeSpans([
    ...todays.flatMap((t) => t.segments.map((s) => ({ start: s.start, end: s.end ?? now }))),
    ...input.records.filter((r) => r.date === today).flatMap(recordSpans),
  ]);
  const ws = hmOn(today, input.workStart ?? DEFAULT_WORK_START);
  const we = Math.min(hmOn(today, input.workEnd ?? DEFAULT_WORK_END), now);
  const breaks = (input.breaks ?? []).map((b) => ({ start: hmOn(today, b.start), end: hmOn(today, b.end) }));
  const out: GapDraft[] = [];
  for (let i = 0; i < covered.length - 1; i++) {
    const start = Math.max(covered[i].end, ws);
    const end = Math.min(covered[i + 1].start, we);
    if (end <= start) continue;
    for (const p of subtractSpans([{ start, end }], breaks)) {
      if (p.end - p.start < UNTRACKED_GAP_MIN_MS) continue;
      out.push({ kind: "gap", id: `gap:${p.start}-${p.end}`, start: p.start, end: p.end });
    }
  }
  return out;
}

const WEEKDAY_JP = ["日", "月", "火", "水", "木", "金", "土"];

function todoCategory(t: TodoTask, todoById: Map<string, TodoTask>, projectTitleById?: Map<string, string>): string {
  const parent = t.parentTaskId ? todoById.get(t.parentTaskId) : undefined;
  const projectId = t.projectId ?? parent?.projectId;
  return (projectId && projectTitleById?.get(projectId)) || t.category || parent?.category || "ToDo";
}

/** 区間 [start, end] の割り当て先の案。見当がつかなければ undefined */
export function suggestForSpan(input: AkariDraftInput, start: number, end: number): GapDraft["suggestion"] {
  const masterById = new Map(input.masters.map((m) => [m.id, m]));
  const todoById = new Map(input.todos.map((t) => [t.id, t]));

  // 1. その間に完了したToDo(最後に完了したもの)
  const done = input.todos
    .filter((t) => t.completed && t.completedAt !== undefined && t.completedAt >= start && t.completedAt <= end)
    .sort((a, b) => b.completedAt! - a.completedAt!)[0];
  if (done) {
    const reason = `この間に「${done.title}」を完了しています`;
    const fromRecord = input.records
      .filter((r) => r.todoTaskId === done.id && r.masterTaskId && masterById.has(r.masterTaskId))
      .sort((a, b) => b.endedAt - a.endedAt)[0];
    const fromTask = input.dailyTasks.find((t) => t.todoTaskId === done.id && t.masterTaskId && masterById.has(t.masterTaskId));
    const byName = input.masters.find((m) => !m.archived && m.name === done.title);
    const master = masterById.get(fromRecord?.masterTaskId ?? fromTask?.masterTaskId ?? "") ?? byName;
    if (master) return { category: master.category, name: master.name, masterTaskId: master.id, reason };
    return { category: todoCategory(done, todoById, input.projectTitleById), name: done.title, reason };
  }

  // 2. 過去4週間の同じ曜日・同じ時間帯
  const mid = new Date((start + end) / 2);
  const weekday = mid.getDay();
  const midMin = mid.getHours() * 60 + mid.getMinutes();
  const lo = midMin - HISTORY_WINDOW_MS / MIN;
  const hi = midMin + HISTORY_WINDOW_MS / MIN;
  const from = shiftDateStr(input.today, -HISTORY_DAYS);
  const tally = new Map<string, { days: Set<string>; overlap: number; master: MasterTask }>();
  for (const r of input.records) {
    if (r.date < from || r.date >= input.today) continue;
    if (new Date(`${r.date}T00:00:00`).getDay() !== weekday) continue;
    const master = r.masterTaskId ? masterById.get(r.masterTaskId) : undefined;
    if (!master || master.archived) continue;
    const spans = r.segments?.length ? r.segments : [{ start: r.startedAt, end: r.endedAt }];
    let overlap = 0;
    for (const s of spans) {
      if (s.end === undefined) continue;
      const d0 = new Date(`${r.date}T00:00:00`).getTime();
      const a = (s.start - d0) / MIN;
      const b = (s.end - d0) / MIN;
      overlap += Math.max(0, Math.min(b, hi) - Math.max(a, lo));
    }
    if (overlap <= 0) continue;
    const cur = tally.get(master.id) ?? { days: new Set<string>(), overlap: 0, master };
    cur.days.add(r.date);
    cur.overlap += overlap;
    tally.set(master.id, cur);
  }
  const best = [...tally.values()]
    .filter((x) => x.days.size >= HISTORY_MIN_DAYS)
    .sort((a, b) => b.days.size - a.days.size || b.overlap - a.overlap)[0];
  if (best) {
    return {
      category: best.master.category,
      name: best.master.name,
      masterTaskId: best.master.id,
      reason: `${WEEKDAY_JP[weekday]}曜のこの時間は、たいてい「${best.master.name}」をしています`,
    };
  }
  return undefined;
}

// ---- 朝の段取り ----

/** 自分自身と未完了サブタスクの期日のうち最も早いもの(lib/todo.ts effectiveDueDate と同じ。DBを読まないようここに置く) */
function effectiveDue(t: TodoTask, subs: TodoTask[]): string | undefined {
  const dates = [t.dueDate, ...subs.filter((s) => !s.completed).map((s) => s.dueDate)].filter((d): d is string => !!d);
  return dates.length ? dates.reduce((min, d) => (d < min ? d : min)) : undefined;
}

function planDraft(input: AkariDraftInput, todays: DailyTask[]): PlanDraft | null {
  const { now, today } = input;
  const nothingPlanned = !todays.some((t) => !t.isProvisional && t.status === "pending");
  const morning = new Date(now).getHours() < PLAN_UNTIL_HOUR;
  const planTime = isKindSuppressed(input.feedback, "plan") ? nothingPlanned : morning || nothingPlanned;

  const todoById = new Map(input.todos.map((t) => [t.id, t]));
  const linked = new Set(todays.filter((t) => t.todoTaskId).map((t) => t.todoTaskId!));
  const open = input.todos.filter((t) => {
    if (t.completed || t.archived || linked.has(t.id)) return false;
    const parent = t.parentTaskId ? todoById.get(t.parentTaskId) : undefined;
    return !(parent && (parent.completed || parent.archived));
  });
  const dayMs = (d: string) => new Date(`${d}T00:00:00`).getTime();
  const items: PlanDraft["items"] = [];
  const used = new Set<string>();
  const push = (t: TodoTask, reason: string) => {
    if (used.has(t.id) || items.length >= PLAN_MAX_ITEMS) return;
    used.add(t.id);
    items.push({ todoId: t.id, title: todoLabel(t, todoById), category: todoCategory(t, todoById, input.projectTitleById), reason });
  };
  if (planTime) {
    open
      .filter((t) => t.dueDate && t.dueDate < today)
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.order - b.order)
      .forEach((t) => push(t, `期日を${Math.round((dayMs(today) - dayMs(t.dueDate!)) / 86400000)}日過ぎています`));
    open.filter((t) => t.dueDate === today).sort((a, b) => a.order - b.order).forEach((t) => push(t, "今日が期日です"));
    const tags = input.waiting?.tags ?? DEFAULT_WAITING_TAGS;
    const nudgeDays = input.waiting?.nudgeDays ?? DEFAULT_WAITING_NUDGE_DAYS;
    open
      .map((t) => ({ t, w: waitingInfo(t, tags, nudgeDays, now) }))
      .filter((x) => x.w?.overdue)
      .sort((a, b) => (b.w!.days ?? 0) - (a.w!.days ?? 0))
      .forEach(({ t, w }) => push(t, `「${w!.tag}」になって${w!.days}日目です。そろそろ確かめどきです`));
  }

  const soon: NonNullable<PlanDraft["soon"]> = [];
  const daysBefore = input.dueSoon ? Math.max(0, Math.floor(input.dueSoon.daysBefore)) : 0;
  if (daysBefore > 0) {
    const subsByParent = new Map<string, TodoTask[]>();
    for (const t of input.todos) if (t.parentTaskId) subsByParent.set(t.parentTaskId, [...(subsByParent.get(t.parentTaskId) ?? []), t]);
    open
      .filter((t) => !t.parentTaskId && !used.has(t.id))
      .map((t) => ({ t, due: effectiveDue(t, subsByParent.get(t.id) ?? []) }))
      .map((x) => ({ ...x, days: x.due ? daysBetweenDateStrs(today, x.due) : -1 }))
      .filter((x) => x.days >= 1 && x.days <= daysBefore)
      .sort((a, b) => a.due!.localeCompare(b.due!) || a.t.order - b.t.order)
      .slice(0, PLAN_MAX_ITEMS)
      .forEach(({ t, days }) =>
        soon.push({
          todoId: t.id,
          title: todoLabel(t, todoById),
          category: todoCategory(t, todoById, input.projectTitleById),
          reason: days === 1 ? "明日が期日です" : `${days}日後が期日です`,
        })
      );
  }
  if (items.length === 0 && soon.length === 0) return null;
  return soon.length ? { kind: "plan", id: `plan:${today}`, items, soon } : { kind: "plan", id: `plan:${today}`, items };
}

// ---- 止め忘れの下書きを留めておく ----
//
// 止め忘れは「最後の操作から20分以上たっている」ことを条件にしているが、最後の操作の時刻は
// 利用者が戻ってきて何か触るたびに進む。下書きは1分ごとに作り直すので、そのままだと戻ってきた途端
// (下書きを読んでいる間)に条件が外れて、下書きが消えてしまう。
// そこで一度出した止め忘れの下書きは、そのまま留めておく(終わったと思われる時刻も出した時のまま)。
// 留めた下書きを下げるのは: 確定した(区間が閉じる)・「まだ続けている」で却下した(今日の dismissed に入る)・
// 作業が計測中でなくなった/別の区間になった(一時停止・終了・再開など)時だけ。
// 留めたものは設定(AKARI_FORGOT_LATCH_KEY)に置くので、開き直しても同じ下書きが出る

export const AKARI_FORGOT_LATCH_KEY = "akari.forgotStopLatch";

export function parseForgotLatch(json: string | null | undefined): ForgotStopDraft[] {
  if (!json) return [];
  try {
    const raw = JSON.parse(json);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (d): d is ForgotStopDraft =>
        !!d && d.kind === "forgotStop" && typeof d.id === "string" && typeof d.taskId === "string" && typeof d.endAt === "number"
    );
  } catch {
    return [];
  }
}

/** 留めた下書きが今も意味を持つか: 作業がまだ同じ区間で計測中で、今日却下していない */
function latchStillValid(d: ForgotStopDraft, dailyTasks: DailyTask[], feedback: AkariFeedback, today: string): boolean {
  if (feedback.dismissed[d.id] === today) return false;
  const t = dailyTasks.find((x) => x.id === d.taskId);
  if (!t || t.status !== "running" || t.date !== today) return false;
  const open = [...t.segments].reverse().find((s) => s.end === undefined);
  return !!open && d.id === `forgotStop:${t.id}:${open.start}` && d.endAt >= open.start;
}

/**
 * 作り直した下書きに、留めておいた止め忘れの下書きを合わせる。
 * 戻り値の latch は次に留めておくもの(今出ている止め忘れの下書きすべて)。drafts の止め忘れは留めたものを優先する
 */
export function mergeForgotLatch(
  drafts: AkariDraft[],
  latched: ForgotStopDraft[],
  dailyTasks: DailyTask[],
  feedback: AkariFeedback,
  today: string
): { drafts: AkariDraft[]; latch: ForgotStopDraft[] } {
  const keep = latched.filter((d) => latchStillValid(d, dailyTasks, feedback, today));
  const keptIds = new Set(keep.map((d) => d.id));
  const fresh = drafts.filter((d): d is ForgotStopDraft => d.kind === "forgotStop" && !keptIds.has(d.id));
  const latch = [...keep, ...fresh];
  const others = drafts.filter((d) => d.kind !== "forgotStop");
  return { drafts: [...latch, ...others], latch };
}
