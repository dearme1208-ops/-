import { describe, expect, it } from "vitest";
import { contentKey, isInboxFileName, opKey, parseInboxJson } from "./autoImportData";

describe("指示ファイルの読み取り", () => {
  it("指示ファイルの名前だけを拾い、結果ファイルは除く", () => {
    expect(isInboxFileName("koutei-inbox.json")).toBe(true);
    expect(isInboxFileName("koutei-inbox-20261227-0900.json")).toBe(true);
    expect(isInboxFileName("koutei-inbox (1).txt")).toBe(true);
    expect(isInboxFileName("koutei-inbox-result.json")).toBe(false);
    expect(isInboxFileName("koutei-now.json")).toBe(false);
    expect(isInboxFileName("koutei-inbox.json.crswap")).toBe(false);
  });
  it("前後の文章や```があっても読め、書きかけはnull", () => {
    expect(parseInboxJson('説明\n```json\n{"a":1}\n```\n')).toEqual({ a: 1 });
    expect(parseInboxJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseInboxJson('{"a":')).toBeNull();
  });
  it("指紋とid", () => {
    expect(contentKey("a")).not.toBe(contentKey("b"));
    expect(opKey({ id: "x" })).toBe("i:x");
    expect(opKey({})).toBeNull();
  });
});
