import { describe, expect, it } from "vitest";
import { ballLabel, boardGroupOf, parseBoard, titleKey, type BoardTask } from "./boardData";

const file = (tasks: unknown[], extra: object = {}) => JSON.stringify({ app: "taskboard-export", version: 1, exportedAt: "2026-12-29T23:29:04+09:00", tasks, ...extra });

describe("parseBoard", () => {
  it("形が違う・壊れているものは理由を返す", () => {
    expect(parseBoard("{").ok).toBe(false);
    expect(parseBoard(file([], { app: "x" })).ok).toBe(false);
    expect(parseBoard(file([], { version: 2 })).ok).toBe(false);
  });
  it("件数が合い、idや件名の無いものは数えて外す", () => {
    const r = parseBoard(file([{ id: "1", title: "a" }, { id: "2", title: "b", done: true }, { title: "idなし" }]));
    expect(r.ok && r.board.tasks.length).toBe(2);
    expect(r.ok && r.board.skipped).toBe(1);
  });
});

describe("boardGroupOf", () => {
  const t = (due: string, done = false) => ({ due, done }) as BoardTask;
  it("今週は日曜まで", () => {
    const today = "2026-12-28"; // 月曜
    expect(boardGroupOf(t("2026-12-27"), today)).toBe("overdue");
    expect(boardGroupOf(t("2026-12-28"), today)).toBe("today");
    expect(boardGroupOf(t("2027-01-03"), today)).toBe("week");
    expect(boardGroupOf(t("2027-01-04"), today)).toBe("later");
    expect(boardGroupOf(t(""), today)).toBe("none");
    expect(boardGroupOf(t("2026-01-01", true), today)).toBe("done");
  });
  it("同じ件名は全角半角と空白の違いだけ同じ", () => {
    expect(titleKey("ＣＡＴ タクト表")).toBe(titleKey("CATタクト表"));
    expect(titleKey("【CAT】タクト表")).not.toBe(titleKey("タクト表"));
  });
});

describe("ballLabel", () => {
  const t = (ball: string, ballSince = "", ballUntil = "") => ({ ball, ballSince, ballUntil });
  it("誰の番と経過日数を出し、期限超過を見分ける", () => {
    expect(ballLabel(t(""), "2026-12-30")).toBeNull();
    expect(ballLabel(t("自分", "2026-12-27"), "2026-12-30")).toMatchObject({ mine: true, text: "自分の番・3日経過", late: false });
    expect(ballLabel(t("小山さん", "2026-12-30", "2026-12-29"), "2026-12-30")).toMatchObject({ mine: false, text: "返事待ち：小山さん・今日から", late: true });
    expect(ballLabel(t("CAT"), "2026-12-30")?.text).toBe("返事待ち：CAT");
  });
});
