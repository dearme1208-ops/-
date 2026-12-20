import { describe, expect, it } from "vitest";
import { todoPaletteFor, DEFAULT_TODO_ACCENT_RGB } from "./todoModeTheme";

describe("todoPaletteFor", () => {
  it("アクセントはそのまま、背景は暗く文字は明るい", () => {
    const p = todoPaletteFor(DEFAULT_TODO_ACCENT_RGB);
    expect(p.accent).toBe(DEFAULT_TODO_ACCENT_RGB);
    const lum = (rgb: string) => Math.max(...rgb.split(" ").map(Number));
    expect(lum(p.ink)).toBeLessThan(60);
    expect(lum(p.cream)).toBeGreaterThan(200);
  });
  it("不正な値や無彩色でも壊れない", () => {
    expect(todoPaletteFor("x").ink.split(" ")).toHaveLength(3);
    expect(todoPaletteFor("128 128 128").ink.split(" ")).toHaveLength(3);
  });
});
