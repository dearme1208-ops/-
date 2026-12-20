import { describe, expect, it } from "vitest";
import { pickCarryOverTasks } from "./carryOver";
import type { DailyTask } from "./types";

function t(p: Partial<DailyTask>): DailyTask {
  return { id: "x", date: "2026-12-18", order: 0, category: "c", name: "n", estimatedSeconds: 0, status: "pending", segments: [], accumulatedMs: 0, isSpontaneous: false, carryOver: true, ...p };
}

describe("pickCarryOverTasks", () => {
  it("持ち越し印の未完了だけを今日に入れる", () => {
    const past = [t({ id: "a", name: "a" }), t({ id: "b", name: "b", carryOver: false }), t({ id: "c", name: "c", status: "done" })];
    expect(pickCarryOverTasks(past, "2026-12-19", []).map((x) => x.id)).toEqual(["a"]);
  });
  it("同じ作業は一番新しい日の状態で判断する(最新が完了なら持ち越さない)", () => {
    const past = [t({ id: "old", date: "2026-12-17" }), t({ id: "new", date: "2026-12-18", status: "done" })];
    expect(pickCarryOverTasks(past, "2026-12-19", [])).toEqual([]);
  });
  it("今日すでに同じ作業があれば重ねない", () => {
    const past = [t({ id: "a" })];
    expect(pickCarryOverTasks(past, "2026-12-19", [t({ id: "today", date: "2026-12-19" })])).toEqual([]);
  });
  it("今日以降・仮計測は対象外", () => {
    expect(pickCarryOverTasks([t({ date: "2026-12-19" }), t({ isProvisional: true, name: "p" })], "2026-12-19", [])).toEqual([]);
  });
});
