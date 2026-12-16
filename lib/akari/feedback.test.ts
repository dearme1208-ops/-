import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../db";
import { AKARI_FEEDBACK_KEY, EMPTY_FEEDBACK, applyFeedback, loadFeedback, parseFeedback, recordFeedback } from "./feedback";

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("灯りの書記の確定・却下の記録", () => {
  it("記録が無い・壊れている時は空の記録", async () => {
    expect(await loadFeedback()).toEqual(EMPTY_FEEDBACK);
    expect(parseFeedback("{oops")).toEqual(EMPTY_FEEDBACK);
    expect(parseFeedback(JSON.stringify({ accepted: { gap: "x", plan: 2 }, rejected: { forgotStop: -1 }, dismissed: { a: "2026-12-15", b: 3 } }))).toEqual({
      accepted: { gap: 0, forgotStop: 0, plan: 2 },
      rejected: { gap: 0, forgotStop: 0, plan: 0 },
      dismissed: { a: "2026-12-15" },
    });
  });

  it("確定・却下を種類ごとに数え、却下したidを今日の日付で覚える(前の日の分は捨てる)", async () => {
    await recordFeedback("gap", "rejected", "gap:1", "2026-12-14");
    await recordFeedback("gap", "accepted", "gap:2", "2026-12-15");
    const fb = await recordFeedback("plan", "rejected", "plan:2026-12-15", "2026-12-15");
    expect(fb).toEqual({
      accepted: { gap: 1, forgotStop: 0, plan: 0 },
      rejected: { gap: 1, forgotStop: 0, plan: 1 },
      dismissed: { "plan:2026-12-15": "2026-12-15" },
    });
    expect(await loadFeedback()).toEqual(fb);
    expect(JSON.parse((await db.settings.get(AKARI_FEEDBACK_KEY))!.value)).toEqual(fb);
  });

  it("applyFeedback は元の記録を変えない", () => {
    const before = parseFeedback(null);
    const after = applyFeedback(before, "forgotStop", "rejected", "f:1", "2026-12-15");
    expect(before).toEqual(EMPTY_FEEDBACK);
    expect(after.rejected.forgotStop).toBe(1);
    expect(EMPTY_FEEDBACK.rejected.forgotStop).toBe(0);
  });
});
