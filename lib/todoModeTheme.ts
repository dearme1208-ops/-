// ToDoモードの配色。アクセント色を1色選ぶと、背景・パネル・文字はその色相から自動で作る
// (暗い背景に、同じ色相をうっすら含ませる)。既定は青。
export const TODO_ACCENT_KEY = "todoMode.accentRgb";
export const TODO_ACCENT_PRESETS = [
  { key: "blue", label: "青", rgb: "74 144 240" },
  { key: "teal", label: "青緑", rgb: "44 184 176" },
  { key: "green", label: "緑", rgb: "88 190 116" },
  { key: "violet", label: "紫", rgb: "150 120 235" },
  { key: "orange", label: "橙", rgb: "240 150 70" },
  { key: "rose", label: "桃", rgb: "232 108 150" },
] as const;
export const DEFAULT_TODO_ACCENT_RGB = TODO_ACCENT_PRESETS[0].rgb;

function parseRgb(rgb: string): [number, number, number] {
  const p = rgb.trim().split(/\s+/).map(Number);
  if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return [74, 144, 240];
  return [p[0], p[1], p[2]];
}

function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 215; // 無彩色を選んだら青みの灰色に
  let h: number;
  if (max === r) h = ((g - b) / (max - min)) * 60;
  else if (max === g) h = ((b - r) / (max - min)) * 60 + 120;
  else h = ((r - g) / (max - min)) * 60 + 240;
  return (h + 360) % 360;
}

function hslToRgbSpace(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `${f(0)} ${f(8)} ${f(4)}`;
}

export interface TodoPalette {
  accent: string;
  ink: string;
  panel: string;
  cream: string;
}

export function todoPaletteFor(accentRgb: string): TodoPalette {
  const [r, g, b] = parseRgb(accentRgb);
  const h = rgbToHue(r, g, b);
  return {
    accent: `${r} ${g} ${b}`,
    ink: hslToRgbSpace(h, 0.38, 0.075),
    panel: hslToRgbSpace(h, 0.32, 0.115),
    cream: hslToRgbSpace(h, 0.3, 0.9),
  };
}
