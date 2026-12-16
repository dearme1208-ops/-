import { describe, expect, it } from "vitest";
import { computeAkariDrafts, isKindSuppressed, mergeForgotLatch, parseForgotLatch, typicalSeconds, type AkariDraftInput } from "./drafts";
import { EMPTY_FEEDBACK } from "./feedback";
import type { AkariFeedback, ForgotStopDraft, GapDraft, PlanDraft } from "./types";
import type { DailyTask, MasterTask, TodoTask, WorkRecord } from "../types";

// 2026-12-15 は火曜日
const TODAY = "2026-12-15";
const MIN = 60_000;
const at = (hm: string, date = TODAY) => new Date(`${date}T${hm}:00`).getTime();

const task = (id: string, extra: Partial<DailyTask> = {}): DailyTask => ({
  id,
  date: TODAY,
  order: 0,
  category: "営業",
  name: `作業${id}`,
  estimatedSeconds: 0,
  status: "done",
  segments: [],
  accumulatedMs: 0,
  isSpontaneous: false,
  ...extra,
});
const done = (id: string, from: string, to: string, extra: Partial<DailyTask> = {}) =>
  task(id, { status: "done", segments: [{ start: at(from), end: at(to) }], ...extra });
const master = (id: string, name: string, extra: Partial<MasterTask> = {}): MasterTask => ({
  id,
  category: "営業",
  name,
  estimatedSeconds: 0,
  isFavorite: false,
  sampleCount: 0,
  createdAt: 0,
  updatedAt: 0,
  ...extra,
});
const rec = (id: string, date: string, from: string, to: string, masterTaskId: string, extra: Partial<WorkRecord> = {}): WorkRecord => ({
  id,
  date,
  category: "営業",
  name: masterTaskId,
  masterTaskId,
  seconds: (at(to, date) - at(from, date)) / 1000,
  startedAt: at(from, date),
  endedAt: at(to, date),
  excludedFromStats: false,
  segments: [{ start: at(from, date), end: at(to, date) }],
  ...extra,
});
const todo = (id: string, extra: Partial<TodoTask> = {}): TodoTask => ({
  id,
  listId: "l",
  title: `ToDo ${id}`,
  important: false,
  completed: false,
  order: 0,
  createdAt: 0,
  ...extra,
});
const fb = (over: Partial<AkariFeedback> = {}): AkariFeedback => ({
  accepted: { ...EMPTY_FEEDBACK.accepted, ...over.accepted },
  rejected: { ...EMPTY_FEEDBACK.rejected, ...over.rejected },
  dismissed: { ...over.dismissed },
});

const base = (over: Partial<AkariDraftInput> = {}): AkariDraftInput => ({
  now: at("15:00"),
  today: TODAY,
  dailyTasks: [],
  records: [],
  todos: [],
  masters: [],
  feedback: fb(),
  ...over,
});

describe("記録のない時間(gap)", () => {
  it("作業と作業の間の15分以上の空白を出す。15分未満・定時外・休憩は除く", () => {
    const drafts = computeAkariDrafts(
      base({
        dailyTasks: [
          done("a", "07:00", "07:30"), // 定時(8:00)前の空白は数えない
          done("b", "08:30", "09:00"),
          done("c", "09:10", "10:00"), // 10分の空白は出さない
          done("d", "11:00", "11:30"), // 10:00-11:00 → 出す
          done("e", "13:30", "14:00"), // 11:30-13:30 から休憩 12:00-13:00 を除く
        ],
        breaks: [{ start: "12:00", end: "13:00" }],
      })
    ) as GapDraft[];
    expect(drafts.map((d) => [d.id, d.start, d.end])).toEqual([
      [`gap:${at("08:00")}-${at("08:30")}`, at("08:00"), at("08:30")],
      [`gap:${at("10:00")}-${at("11:00")}`, at("10:00"), at("11:00")],
      [`gap:${at("11:30")}-${at("12:00")}`, at("11:30"), at("12:00")],
      [`gap:${at("13:00")}-${at("13:30")}`, at("13:00"), at("13:30")],
    ]);
    expect(drafts.every((d) => d.kind === "gap" && !d.provisionalTaskId)).toBe(true);
  });

  it("本日の作業を通らずに足した今日の実績の時間は、空白に数えない(区間を失った実績は長さが合う時だけ)", () => {
    const drafts = computeAkariDrafts(
      base({
        dailyTasks: [done("a", "09:00", "09:30"), done("b", "11:00", "11:30")],
        records: [
          // 実績編集の「過去の実績を追加」: 10:00-10:30
          rec("m", TODAY, "10:00", "10:30", "mm"),
          // 区間が無く、始まり〜終わりが秒数より長い実績(どこか分からない)は数えない
          rec("x", TODAY, "09:30", "11:00", "xx", { segments: undefined, seconds: 600 }),
        ],
      })
    ) as GapDraft[];
    expect(drafts.map((d) => [d.start, d.end])).toEqual([
      [at("09:30"), at("10:00")],
      [at("10:30"), at("11:00")],
    ]);
  });

  it("5分以上の仮計測を出す(計測中なら今まで)。5分未満は出さない", () => {
    const drafts = computeAkariDrafts(
      base({
        dailyTasks: [
          task("p", { isProvisional: true, status: "running", segments: [{ start: at("14:40") }] }),
          task("q", { date: "2026-12-14", isProvisional: true, status: "paused", segments: [{ start: at("09:00", "2026-12-14"), end: at("10:00", "2026-12-14") }] }),
        ],
      })
    ) as GapDraft[];
    expect(drafts).toEqual([{ kind: "gap", id: "gap:p", start: at("14:40"), end: at("15:00"), provisionalTaskId: "p" }]);
    expect(computeAkariDrafts(base({ now: at("14:44"), dailyTasks: [task("p", { isProvisional: true, status: "running", segments: [{ start: at("14:40") }] })] }))).toEqual([]);
  });

  it("その間に完了したToDoがあれば、その作業(実績から作業マスタ)を案にする", () => {
    const drafts = computeAkariDrafts(
      base({
        dailyTasks: [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")],
        masters: [master("m1", "見積作成")],
        todos: [todo("t1", { title: "A社見積", completed: true, completedAt: at("10:40") })],
        records: [rec("r", "2026-12-10", "09:00", "09:30", "m1", { todoTaskId: "t1" })],
      })
    ) as GapDraft[];
    expect(drafts[0].suggestion).toEqual({ category: "営業", name: "見積作成", masterTaskId: "m1", reason: "この間に「A社見積」を完了しています" });
  });

  it("完了したToDoに作業マスタが見つからなければ、ToDoの名前と区分(案件名→分類→親の分類→ToDo)を案にする", () => {
    const input = base({
      dailyTasks: [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")],
      todos: [
        todo("parent", { category: "単価改定" }),
        todo("t1", { title: "資料", parentTaskId: "parent", completed: true, completedAt: at("10:40") }),
      ],
    });
    expect((computeAkariDrafts(input)[0] as GapDraft).suggestion).toEqual({ category: "単価改定", name: "資料", reason: "この間に「資料」を完了しています" });
    input.todos[0].projectId = "pr";
    input.projectTitleById = new Map([["pr", "B社案件"]]);
    expect((computeAkariDrafts(input)[0] as GapDraft).suggestion?.category).toBe("B社案件");
  });

  it("過去4週間の同じ曜日・同じ時間帯(±45分)に2日以上している作業を案にする", () => {
    const records = [
      rec("r1", "2026-12-08", "10:00", "11:00", "受注"), // 火曜
      rec("r2", "2026-12-01", "10:15", "10:45", "受注"), // 火曜
      rec("r3", "2026-12-08", "10:00", "10:20", "電話"), // 1日だけ
      rec("r4", "2026-12-09", "10:00", "11:00", "電話"), // 水曜
      rec("r5", "2026-12-14", "10:00", "11:00", "電話"), // 月曜
      rec("r6", "2026-11-10", "10:00", "11:00", "電話"), // 5週前
      rec("r7", "2026-12-08", "15:00", "16:00", "電話"), // 時間帯が違う
    ];
    const drafts = computeAkariDrafts(
      base({
        dailyTasks: [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")],
        masters: [master("受注", "受注入力"), master("電話", "電話対応")],
        records,
      })
    ) as GapDraft[];
    expect(drafts[0].suggestion).toEqual({
      category: "営業",
      name: "受注入力",
      masterTaskId: "受注",
      reason: "火曜のこの時間は、たいてい「受注入力」をしています",
    });
    // 1日分しかなければ案は付けない
    const one = computeAkariDrafts(base({ dailyTasks: [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")], masters: [master("受注", "受注入力")], records: [records[0]] }));
    expect((one[0] as GapDraft).suggestion).toBeUndefined();
  });

  it("今日却下した下書きは出さない(昨日の却下は関係ない)", () => {
    const dailyTasks = [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")];
    const id = `gap:${at("10:00")}-${at("11:00")}`;
    expect(computeAkariDrafts(base({ dailyTasks, feedback: fb({ dismissed: { [id]: TODAY } }) }))).toEqual([]);
    expect(computeAkariDrafts(base({ dailyTasks, feedback: fb({ dismissed: { [id]: "2026-12-14" } }) }))).toHaveLength(1);
  });

  it("gap の却下が続いていれば、時間は出すが割り当て先の案は付けない", () => {
    const input = base({
      dailyTasks: [done("a", "09:00", "10:00"), done("b", "11:00", "12:00")],
      todos: [todo("t1", { completed: true, completedAt: at("10:30") })],
      feedback: fb({ rejected: { gap: 3, forgotStop: 0, plan: 0 }, accepted: { gap: 1, forgotStop: 0, plan: 0 } }),
    });
    const d = computeAkariDrafts(input) as GapDraft[];
    expect(d).toHaveLength(1);
    expect(d[0].suggestion).toBeUndefined();
  });
});

describe("止め忘れ(forgotStop)", () => {
  const running = (start: string, extra: Partial<DailyTask> = {}) =>
    task("r", { status: "running", masterTaskId: "m", name: "受注入力", segments: [{ start: at(start) }], ...extra });

  it("いつもの2倍(最低60分)を超え、最後の操作から20分以上たっていれば、max(開始+いつも, 最後の操作)を終わりの案にする", () => {
    const masters = [master("m", "受注入力", { estimatedSeconds: 40 * 60 })];
    const d = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00")], masters, lastActivityAt: at("10:15") })) as ForgotStopDraft[];
    expect(d).toEqual([
      {
        kind: "forgotStop",
        id: `forgotStop:r:${at("09:00")}`,
        taskId: "r",
        taskLabel: "営業 / 受注入力",
        endAt: at("10:15"),
        reason: "いつもは約40分の作業です。最後に操作したのは10:15です",
      },
    ]);
    // 最後の操作が区間より前なら、開始+いつもの所要時間
    const d2 = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00")], masters, lastActivityAt: at("08:50") })) as ForgotStopDraft[];
    expect(d2[0].endAt).toBe(at("09:40"));
  });

  it("まだ短い・最近操作している時は出さない", () => {
    const masters = [master("m", "受注入力", { estimatedSeconds: 40 * 60 })];
    // 60分以内
    expect(computeAkariDrafts(base({ now: at("09:55"), dailyTasks: [running("09:00")], masters }))).toEqual([]);
    // 最後の操作から20分以内
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00")], masters, lastActivityAt: at("10:45") }))).toEqual([]);
    // いつもが50分なら100分を超えるまで出さない
    const longer = [master("m", "受注入力", { estimatedSeconds: 50 * 60 })];
    expect(computeAkariDrafts(base({ now: at("10:30"), dailyTasks: [running("09:00")], masters: longer }))).toEqual([]);
    expect(computeAkariDrafts(base({ now: at("10:45"), dailyTasks: [running("09:00")], masters: longer }))).toHaveLength(1);
    // 仮計測は止め忘れではなく gap で扱う
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00", { isProvisional: true })], masters })).every((x) => x.kind === "gap")).toBe(true);
  });

  it("終わりの案は今より後にしない。手掛かりが無ければ出さない", () => {
    // 想定なし・最後の操作なし → 出さない
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00")] }))).toEqual([]);
    // いつもの所要時間は実績の中央値からも求める
    const records = [rec("a", "2026-12-01", "09:00", "09:30", "m"), rec("b", "2026-12-02", "09:00", "09:40", "m"), rec("c", "2026-12-03", "09:00", "10:00", "m")];
    expect(typicalSeconds(running("09:00"), [], records)).toBe(40 * 60);
    const d = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running("09:00")], records })) as ForgotStopDraft[];
    expect(d[0].endAt).toBe(at("09:40"));
    expect(d[0].reason).toBe("いつもは約40分の作業です");
  });

  it("forgotStop の却下が続いていれば1日1件まで", () => {
    const masters = [master("m", "受注入力", { estimatedSeconds: 10 * 60 })];
    const two = [running("09:00"), running("09:30", { id: "r2" })];
    const suppressed = fb({ rejected: { gap: 0, forgotStop: 3, plan: 0 } });
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: two, masters }))).toHaveLength(2);
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: two, masters, feedback: suppressed }))).toHaveLength(1);
    const dismissedToday = fb({ rejected: { gap: 0, forgotStop: 3, plan: 0 }, dismissed: { "forgotStop:x:1": TODAY } });
    expect(computeAkariDrafts(base({ now: at("11:00"), dailyTasks: two, masters, feedback: dismissedToday }))).toEqual([]);
  });
});

describe("朝の段取り(plan)", () => {
  const todos = [
    todo("late2", { dueDate: "2026-12-12" }),
    todo("late1", { dueDate: "2026-12-10", category: "見積" }),
    todo("today", { dueDate: TODAY }),
    todo("wait", { tag: "客先確認中", tagChangedAt: at("10:00", "2026-12-11") }),
    todo("waitNew", { tag: "客先確認中", tagChangedAt: at("10:00", "2026-12-14") }),
    todo("doneOne", { dueDate: "2026-12-01", completed: true }),
    todo("archived", { dueDate: "2026-12-01", archived: true }),
    todo("linked", { dueDate: "2026-12-01" }),
    todo("future", { dueDate: "2026-12-20" }),
  ];

  it("期日切れ(古い順)→本日期日→催促どきの返事待ち、今日の作業に入っていないものを出す", () => {
    const d = computeAkariDrafts(base({ now: at("09:00"), todos, dailyTasks: [task("x", { status: "pending", todoTaskId: "linked" })] })) as PlanDraft[];
    expect(d).toHaveLength(1);
    expect(d[0].id).toBe(`plan:${TODAY}`);
    expect(d[0].items.map((i) => [i.todoId, i.category, i.reason])).toEqual([
      ["late1", "見積", "期日を5日過ぎています"],
      ["late2", "ToDo", "期日を3日過ぎています"],
      ["today", "ToDo", "今日が期日です"],
      ["wait", "ToDo", "「客先確認中」になって5日目です。そろそろ確かめどきです"],
    ]);
  });

  it("最大5件。正午を過ぎたら、予定がまだ無い時だけ出す", () => {
    const many = Array.from({ length: 8 }, (_, i) => todo(`t${i}`, { dueDate: "2026-12-01" }));
    expect((computeAkariDrafts(base({ now: at("09:00"), todos: many }))[0] as PlanDraft).items).toHaveLength(5);
    const pending = [task("x", { status: "pending" })];
    expect(computeAkariDrafts(base({ now: at("13:00"), todos, dailyTasks: pending }))).toEqual([]);
    expect(computeAkariDrafts(base({ now: at("13:00"), todos }))).toHaveLength(1);
  });

  it("plan の却下が続いていれば、午前でも予定がある日は出さない", () => {
    const suppressed = fb({ rejected: { gap: 0, forgotStop: 0, plan: 4 }, accepted: { gap: 0, forgotStop: 0, plan: 1 } });
    expect(computeAkariDrafts(base({ now: at("09:00"), todos, dailyTasks: [task("x", { status: "pending" })], feedback: suppressed }))).toEqual([]);
    expect(computeAkariDrafts(base({ now: at("09:00"), todos, feedback: suppressed }))).toHaveLength(1);
  });
});

describe("並び順と控え", () => {
  it("止め忘れ → 空白(古い順) → 段取り", () => {
    const d = computeAkariDrafts(
      base({
        now: at("11:30"),
        dailyTasks: [done("b", "09:30", "09:40"), done("a", "08:00", "09:00"), task("r", { status: "running", segments: [{ start: at("10:00") }], estimatedSeconds: 20 * 60 })],
        todos: [todo("t", { dueDate: "2026-12-01" })],
      })
    );
    expect(d.map((x) => x.kind)).toEqual(["forgotStop", "gap", "gap", "plan"]);
    expect((d[1] as GapDraft).start).toBeLessThan((d[2] as GapDraft).start);
  });

  it("却下3回以上かつ確定の2倍より多い時だけ控える", () => {
    expect(isKindSuppressed(fb({ rejected: { gap: 2, forgotStop: 0, plan: 0 } }), "gap")).toBe(false);
    expect(isKindSuppressed(fb({ rejected: { gap: 3, forgotStop: 0, plan: 0 } }), "gap")).toBe(true);
    expect(isKindSuppressed(fb({ rejected: { gap: 4, forgotStop: 0, plan: 0 }, accepted: { gap: 2, forgotStop: 0, plan: 0 } }), "gap")).toBe(false);
    expect(isKindSuppressed(fb({ rejected: { gap: 5, forgotStop: 0, plan: 0 }, accepted: { gap: 2, forgotStop: 0, plan: 0 } }), "gap")).toBe(true);
  });
});

describe("止め忘れの下書きを留めておく(mergeForgotLatch)", () => {
  const masters = [master("m", "受注入力", { estimatedSeconds: 40 * 60 })];
  const running = task("r", { status: "running", masterTaskId: "m", name: "受注入力", segments: [{ start: at("09:00") }] });

  it("戻ってきて操作した後(最後の操作が進んで作り直しでは出ない)も、出した下書きを同じ時刻のまま出し続ける", () => {
    const first = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running], masters, lastActivityAt: at("10:15") }));
    const m1 = mergeForgotLatch(first, [], [running], fb(), TODAY);
    expect(m1.latch).toHaveLength(1);
    expect(m1.latch[0].endAt).toBe(at("10:15"));
    // 11:01 に操作 → 作り直しでは出ない
    const again = computeAkariDrafts(base({ now: at("11:02"), dailyTasks: [running], masters, lastActivityAt: at("11:01") }));
    expect(again).toEqual([]);
    const m2 = mergeForgotLatch(again, parseForgotLatch(JSON.stringify(m1.latch)), [running], fb(), TODAY);
    expect(m2.drafts).toEqual(m1.latch);
  });

  it("「まだ続けている」(今日却下)・区間が閉じた・計測中でなくなった時は下げる", () => {
    const d = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running], masters, lastActivityAt: at("10:15") }));
    const latch = mergeForgotLatch(d, [], [running], fb(), TODAY).latch;
    const id = latch[0].id;
    expect(mergeForgotLatch([], latch, [running], fb({ dismissed: { [id]: TODAY } }), TODAY).drafts).toEqual([]);
    const finished = { ...running, status: "done" as const, segments: [{ start: at("09:00"), end: at("10:15") }] };
    expect(mergeForgotLatch([], latch, [finished], fb(), TODAY).drafts).toEqual([]);
    const resumed = { ...running, segments: [{ start: at("09:00"), end: at("10:00") }, { start: at("10:30") }] };
    expect(mergeForgotLatch([], latch, [resumed], fb(), TODAY)).toEqual({ drafts: [], latch: [] });
  });

  it("留めたものと作り直したものが同じ下書きなら一つにし、ほかの下書きはそのまま後ろに並べる", () => {
    const d = computeAkariDrafts(base({ now: at("11:00"), dailyTasks: [running, done("a", "08:00", "08:30")], masters, lastActivityAt: at("10:15") }));
    const latch = mergeForgotLatch(d, [], [running], fb(), TODAY).latch;
    const m = mergeForgotLatch(d, latch, [running], fb(), TODAY);
    expect(m.drafts.filter((x) => x.kind === "forgotStop")).toHaveLength(1);
    expect(m.drafts.length).toBe(d.length);
    expect(parseForgotLatch("壊れた")).toEqual([]);
  });
});

describe("段取りの「近く期日が来るもの」(soon)", () => {
  it("知らせの日数以内で明日以降が期日のToDo(サブタスクの期日も見る)を、段取りの候補とは別に並べる", () => {
    const todos = [
      todo("late", { dueDate: "2026-12-10" }),
      todo("tomorrow", { dueDate: "2026-12-16" }),
      todo("in3", { dueDate: "2026-12-18" }),
      todo("in5", { dueDate: "2026-12-20" }),
      todo("parent"),
      todo("sub", { parentTaskId: "parent", dueDate: "2026-12-17" }),
    ];
    const d = computeAkariDrafts(base({ now: at("09:00"), todos, dueSoon: { daysBefore: 3 } })) as PlanDraft[];
    expect(d[0].items.map((i) => i.todoId)).toEqual(["late"]);
    expect(d[0].soon!.map((i) => [i.todoId, i.reason])).toEqual([
      ["tomorrow", "明日が期日です"],
      ["parent", "2日後が期日です"],
      ["in3", "3日後が期日です"],
    ]);
    // 知らせない設定なら出さない
    expect((computeAkariDrafts(base({ now: at("09:00"), todos, dueSoon: null }))[0] as PlanDraft).soon).toBeUndefined();
  });

  it("午後で予定がある日でも、近く期日が来るものだけで下書きを出す", () => {
    const todos = [todo("late", { dueDate: "2026-12-10" }), todo("tomorrow", { dueDate: "2026-12-16" })];
    const pending = [task("x", { status: "pending" })];
    const d = computeAkariDrafts(base({ now: at("15:00"), todos, dailyTasks: pending, dueSoon: { daysBefore: 1 } })) as PlanDraft[];
    expect(d).toHaveLength(1);
    expect(d[0].items).toEqual([]);
    expect(d[0].soon!.map((i) => i.todoId)).toEqual(["tomorrow"]);
  });
});
