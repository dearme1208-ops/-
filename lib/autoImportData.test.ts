import { describe, expect, it } from "vitest";
import { parseInbox } from "./autoImportData";

describe("parseInbox", () => {
  it("壊れたJSONはnull(次の回で読み直す)", () => {
    expect(parseInbox("{")).toBeNull();
    expect(parseInbox("{}")).toBeNull();
  });
  it("正しい指示と誤った指示を分け、idの無いものは扱わない", () => {
    const r = parseInbox(
      JSON.stringify({
        operations: [
          { id: "1", type: "add", title: "a", dueDate: "2026-12-28" },
          { id: "2", type: "add", title: "b", dueDate: "2026-02-30" },
          { id: "3", type: "delete", todoId: "x" },
          { id: "4", type: "update" },
          { type: "add", title: "idなし" },
        ],
      })
    )!;
    expect(r.ops.map((o) => o.id)).toEqual(["1"]);
    expect(r.invalid.map((o) => o.id)).toEqual(["2", "3", "4"]);
  });
});
