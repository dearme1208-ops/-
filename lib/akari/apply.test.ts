import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../db";
import type { DailyTask, TodoTask } from "../types";
import { acceptForgotStop, acceptGap, acceptPlan, undoAkari } from "./apply";
import { subscribeCompletionPopup } from "../completionPopup";
import { isCompletionQuiet } from "./quiet";
import type { GapDraft } from "./types";

const TODAY = "2026-12-15";
const at = (hm: string) => new Date(`${TODAY}T${hm}:00`).getTime();

const task = (id: string, extra: Partial<DailyTask> = {}): DailyTask => ({
  id,
  date: TODAY,
  order: 0,
  category: "営業",
  name: `作業${id}`,
  estimatedSeconds: 0,
  status: "pending",
  segments: [],
  accumulatedMs: 0,
  isSpontaneous: false,
  ...extra,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("空白の確定", () => {
  it("その時間を完了した作業として置き、元に戻せる(作った作業マスタも消す)", async () => {
    const draft: GapDraft = { kind: "gap", id: "gap:x", start: at("10:00"), end: at("10:30") };
    const r = await acceptGap(draft, { category: "営業", name: "受注入力" });
    expect(r.ok).toBe(true);
    const tasks = await db.dailyTasks.toArray();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: "done", name: "受注入力", startedAt: at("10:00"), endedAt: at("10:30") });
    const recs = await db.records.toArray();
    expect(recs.map((x) => [x.name, x.seconds])).toEqual([["受注入力", 1800]]);
    expect(await db.masterTasks.count()).toBe(1);

    expect(r.ok && (await r.undo())).toBe(true);
    expect(await db.dailyTasks.count()).toBe(0);
    expect(await db.records.count()).toBe(0);
    expect(await db.masterTasks.count()).toBe(0);
  });

  it("その間に同じ時間を別の作業で記録していたら断る", async () => {
    await db.dailyTasks.add(task("a", { status: "done", segments: [{ start: at("10:10"), end: at("10:20") }] }));
    const r = await acceptGap({ kind: "gap", id: "gap:x", start: at("10:00"), end: at("10:30") }, { category: "営業", name: "受注入力" });
    expect(r.ok).toBe(false);
  });

  it("本日の作業を通らずに足した実績がその時間にあれば断る(二重に数えない)", async () => {
    const s = at("10:05");
    const e = at("10:20");
    await db.records.add({ id: "m", date: TODAY, category: "営業", name: "手入力", seconds: (e - s) / 1000, startedAt: s, endedAt: e, excludedFromStats: false, segments: [{ start: s, end: e }] });
    const r = await acceptGap({ kind: "gap", id: "gap:x", start: at("10:00"), end: at("10:30") }, { category: "営業", name: "受注入力" });
    expect(r.ok).toBe(false);
    expect(await db.dailyTasks.count()).toBe(0);
  });

  it("確定の後に変わった行があれば、元に戻さない", async () => {
    const r = await acceptGap({ kind: "gap", id: "gap:x", start: at("10:00"), end: at("10:30") }, { category: "営業", name: "受注入力" });
    const t = (await db.dailyTasks.toArray())[0];
    await db.dailyTasks.update(t.id, { note: "あとで書いたメモ" });
    expect(r.ok && (await r.undo())).toBe(false);
    expect((await db.dailyTasks.get(t.id))?.note).toBe("あとで書いたメモ");
  });
});

describe("仮計測の確定", () => {
  it("止まっている仮計測は、全部を選んだ作業の完了した記録にして仮計測を消す", async () => {
    await db.dailyTasks.add(task("p", { isProvisional: true, status: "paused", name: "未割り当て", segments: [{ start: at("09:00"), end: at("09:20") }], accumulatedMs: 20 * 60_000 }));
    const r = await acceptGap({ kind: "gap", id: "gap:p", start: at("09:00"), end: at("09:20"), provisionalTaskId: "p" }, { category: "営業", name: "電話対応" });
    expect(r.ok).toBe(true);
    expect(await db.dailyTasks.get("p")).toBeUndefined();
    const all = await db.dailyTasks.toArray();
    expect(all.map((t) => [t.name, t.status, t.isProvisional ?? false])).toEqual([["電話対応", "done", false]]);
    expect((await db.records.toArray()).map((x) => x.seconds)).toEqual([1200]);

    expect(r.ok && (await r.undo())).toBe(true);
    expect((await db.dailyTasks.toArray()).map((t) => t.id)).toEqual(["p"]);
    expect(await db.records.count()).toBe(0);
  });

  it("計測中の仮計測は、案の終わりまでを記録し、その後は仮計測のまま続ける", async () => {
    await db.dailyTasks.add(task("p", { isProvisional: true, status: "running", segments: [{ start: at("09:00") }] }));
    const r = await acceptGap({ kind: "gap", id: "gap:p", start: at("09:00"), end: at("09:30"), provisionalTaskId: "p" }, { category: "営業", name: "電話対応" });
    expect(r.ok).toBe(true);
    const p = await db.dailyTasks.get("p");
    expect(p).toMatchObject({ isProvisional: true, status: "running", segments: [{ start: at("09:30") }] });
    const rec = (await db.records.toArray())[0];
    expect([rec.name, rec.seconds]).toEqual(["電話対応", 1800]);
  });

  it("案を作った後に仮計測の前の方が割り当てられていたら(始まりが変わっていたら)断る", async () => {
    await db.dailyTasks.add(task("p", { isProvisional: true, status: "paused", segments: [{ start: at("09:15"), end: at("09:30") }], accumulatedMs: 15 * 60_000 }));
    const r = await acceptGap({ kind: "gap", id: "gap:p", start: at("09:00"), end: at("09:30"), provisionalTaskId: "p" }, { category: "営業", name: "電話対応" });
    expect(r).toMatchObject({ ok: false });
    expect(await db.records.count()).toBe(0);
    expect((await db.dailyTasks.get("p"))?.segments).toEqual([{ start: at("09:15"), end: at("09:30") }]);
  });

  it("仮計測がもう無ければ断る", async () => {
    const r = await acceptGap({ kind: "gap", id: "gap:p", start: at("09:00"), end: at("09:30"), provisionalTaskId: "p" }, { category: "営業", name: "電話対応" });
    expect(r).toMatchObject({ ok: false });
  });
});

describe("止め忘れの確定", () => {
  it("計測中の作業を案の時刻で完了にし、元に戻すと計測中へ戻る", async () => {
    const start = Date.now() - 3 * 3600_000;
    const endAt = start + 40 * 60_000;
    await db.dailyTasks.add(task("r", { date: TODAY, status: "running", name: "受注入力", segments: [{ start }], startedAt: start }));
    const r = await acceptForgotStop({ kind: "forgotStop", id: "f", taskId: "r", taskLabel: "営業 / 受注入力", endAt, reason: "" });
    expect(r.ok).toBe(true);
    expect(await db.dailyTasks.get("r")).toMatchObject({ status: "done", endedAt: endAt, segments: [{ start, end: endAt }] });
    expect((await db.records.toArray())[0].seconds).toBe(2400);

    expect(r.ok && (await r.undo())).toBe(true);
    expect(await db.dailyTasks.get("r")).toMatchObject({ status: "running", segments: [{ start }] });
    expect(await db.records.count()).toBe(0);
  });

  it("もう計測中でなければ断る", async () => {
    await db.dailyTasks.add(task("r", { status: "paused", segments: [{ start: 1, end: 2 }] }));
    const r = await acceptForgotStop({ kind: "forgotStop", id: "f", taskId: "r", taskLabel: "", endAt: 2, reason: "" });
    expect(r.ok).toBe(false);
  });
});

describe("段取りの確定", () => {
  const todo = (id: string, extra: Partial<TodoTask> = {}): TodoTask => ({ id, listId: "l", title: `ToDo ${id}`, important: false, completed: false, order: 0, createdAt: 0, ...extra });

  it("選んだToDoを予定に入れ(完了したものは飛ばす)、元に戻すと手を付けていない予定を消す", async () => {
    await db.todoTasks.bulkAdd([todo("a"), todo("b", { completed: true })]);
    const r = await acceptPlan(
      [
        { todoId: "a", title: "ToDo a", category: "見積", reason: "" },
        { todoId: "b", title: "ToDo b", category: "見積", reason: "" },
      ],
      TODAY
    );
    expect(r).toMatchObject({ ok: true, added: 1 });
    const tasks = await db.dailyTasks.toArray();
    expect(tasks.map((t) => [t.todoTaskId, t.category, t.name, t.status])).toEqual([["a", "見積", "ToDo a", "pending"]]);
    expect(r.ok && (await r.undo())).toBe(true);
    expect(await db.dailyTasks.count()).toBe(0);
  });

  it("どれも入れられなければ ok: false", async () => {
    const r = await acceptPlan([{ todoId: "nope", title: "", category: "", reason: "" }], TODAY);
    expect(r.ok).toBe(false);
  });
});

describe("確定の時の完了の知らせ", () => {
  it("止め忘れ・空白の確定では、完了の知らせが確定の最中に届く(画面はそれを出さない)。確定の後は静かでない", async () => {
    const seen: boolean[] = [];
    const off = subscribeCompletionPopup(() => seen.push(isCompletionQuiet()));
    try {
      await db.dailyTasks.add(task("r", { status: "running", segments: [{ start: at("09:00") }], startedAt: at("09:00") }));
      expect((await acceptForgotStop({ kind: "forgotStop", id: "f", taskId: "r", taskLabel: "", endAt: at("09:40"), reason: "" })).ok).toBe(true);
      expect((await acceptGap({ kind: "gap", id: "g", start: at("10:00"), end: at("10:30") }, { category: "営業", name: "受注入力" })).ok).toBe(true);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every(Boolean)).toBe(true);
      expect(isCompletionQuiet()).toBe(false);
    } finally {
      off();
    }
  });
});
