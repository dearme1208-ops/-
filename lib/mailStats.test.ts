import { describe, expect, it } from "vitest";
import { customerRows, mailCheer, mailFiscalYear, parseMailStats, topMonths, workdaysSinceUpdate, type MailStats } from "@/lib/mailStats";

// 数字・会社名はすべて作り物(公開リポジトリなので本物は書かない)
const file = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: "koutei-mail-stats",
    version: 1,
    through: "2026-12-25",
    updatedAt: "2026-12-25T17:45:00+09:00",
    today: { date: "2026-12-25", sent: 3, chars: 400, replies: 2 },
    months: [
      { ym: "2026-12", sent: 20, chars: 5000, out: 12, in: 8 },
      { ym: "2025-04", sent: 10, chars: 900, out: 4, in: 6 },
      { ym: "2026-10", sent: 30, chars: 4000, out: 20, in: 10 },
    ],
    years: { "2025": { sent: 60, chars: 7000, days: 10, replies: 5 }, "2026": { sent: 50, chars: 9000, days: 5, replies: 9 } },
    customers: [
      { name: "見本商事", recv: { "2025": 5, "2026": 1 }, sent: { "2025": 2, "2026": 0 } },
      { name: "見本工業", recv: { "2026": 4 }, sent: { "2026": 3 } },
      { name: "見本運輸", recv: {}, sent: {} },
    ],
    excluded: 7,
    closedDays: ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04"],
    ...over,
  });
const stats = (over?: Record<string, unknown>) => parseMailStats(file(over)) as MailStats;

describe("メールの記録の読み取り", () => {
  it("月は古い順に並べ、先頭の目印(BOM)があっても読める", () => {
    expect(parseMailStats("\uFEFF" + file())!.months.map((m) => m.ym)).toEqual(["2025-04", "2026-10", "2026-12"]);
  });
  it("書きかけ・別の形式・日付なしは null にする(前の数字を残すため)", () => {
    expect(parseMailStats(file().slice(0, 80))).toBeNull();
    expect(parseMailStats(file({ format: "other" }))).toBeNull();
    expect(parseMailStats(file({ through: "" }))).toBeNull();
    expect(parseMailStats(file({ months: [] }))).toBeNull();
    expect(parseMailStats("null")).toBeNull();
  });
  it("数字でない値は0として扱う", () => {
    expect(stats({ months: [{ ym: "2026-12", sent: "x", chars: -5 }] }).months[0]).toEqual({ ym: "2026-12", sent: 0, chars: 0, out: 0, in: 0 });
  });
});

describe("メールの記録の計算", () => {
  it("年度は4月始まり", () => {
    expect([mailFiscalYear("2026-03"), mailFiscalYear("2026-04")]).toEqual(["2025", "2026"]);
  });
  it("最高の月は、件数と文字数で別々に選ぶ", () => {
    expect(topMonths(stats(), "sent", 1)[0].ym).toBe("2026-10");
    expect(topMonths(stats(), "chars", 1)[0].ym).toBe("2026-12");
  });
  it("お客様は送信と受信の合計が多い順で、その期間に0通の会社は出さない", () => {
    expect(customerRows(stats(), ["2026"]).map((r) => r.name)).toEqual(["見本工業", "見本商事"]);
    expect(customerRows(stats(), ["2025", "2026"]).map((r) => r.name)).toEqual(["見本商事", "見本工業"]);
  });
  it("励みの一言は、言える事実がある時だけ出る", () => {
    expect(mailCheer(stats())!.detail).toContain("あと10通");
    const low = { "2025": { sent: 60, chars: 7000, days: 10, replies: 5 }, "2026": { sent: 5, chars: 90, days: 5, replies: 1 } };
    expect(mailCheer(stats({ years: low }))).toBeNull();
    expect(mailCheer(stats({ months: [{ ym: "2026-11", sent: 1 }, { ym: "2026-12", sent: 2 }] }))!.title).toContain("12月の件数");
  });
  it("止まった日数は、土日と会社の休みを数えない", () => {
    expect(workdaysSinceUpdate(stats(), "2026-12-28")).toBe(0);
    expect(workdaysSinceUpdate(stats(), "2026-12-30")).toBe(2);
    expect(workdaysSinceUpdate(stats(), "2027-01-05")).toBe(2);
    expect(workdaysSinceUpdate(stats(), "2027-01-06")).toBe(3);
  });
});
