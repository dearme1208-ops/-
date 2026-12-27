import { useSetting } from "./settings";

export interface AccentPreset {
  key: string;
  label: string;
  rgb: string; // "r g b" 形式（Tailwindのrgb(var(--accent-rgb) / <alpha-value>)用）
}

// 単色パレットの方針は維持しつつ、アクセント色（alert）の色相だけ選べるようにするプリセット
export const ACCENT_PRESETS: AccentPreset[] = [
  { key: "red", label: "レッド", rgb: "194 59 59" },
  { key: "blue", label: "ブルー", rgb: "58 108 189" },
  { key: "green", label: "グリーン", rgb: "63 143 87" },
  { key: "amber", label: "アンバー", rgb: "196 135 45" },
  { key: "purple", label: "パープル", rgb: "137 82 189" },
];

export const DEFAULT_ACCENT_RGB = ACCENT_PRESETS[0].rgb;

// カスタムテーマ("off"の基調色をそのまま初期値にする)。ink=背景、cream=文字、panel=パネル背景
export const DEFAULT_CUSTOM_INK_RGB = "11 11 12";
export const DEFAULT_CUSTOM_CREAM_RGB = "233 230 189";
export const DEFAULT_CUSTOM_PANEL_RGB = "21 21 23";

// 設定保存用の"r g b"形式(Tailwindのrgb(var(--x-rgb) / <alpha-value>)用)と、
// <input type="color">用の"#rrggbb"形式を相互変換する
export function rgbSpaceToHex(rgb: string): string {
  const parts = rgb.trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return "#000000";
  return `#${parts.map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgbSpace(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return "0 0 0";
  return [m[1], m[2], m[3]].map((h) => parseInt(h, 16)).join(" ");
}

// ===== 演出テーマ(オフ / ロボトミーコーポレーション風 / VA-11 HALL-A風 / ペルソナ5風 /
//       ぼくのなつやすみ風) =====
// 各タブから同じ判定・階級ロジックを使い回すための共通定義。
// CSS側の有効/無効はhtml[data-visual-mode]属性(VisualModeInit.tsxが反映)で切り替わる。
// lobotomy以外は基調色(ink/cream/panel/accent)自体をCSS変数レベルで丸ごと差し替えるため、
// 既存の text-alert / bg-alert / border-alert / text-cream 等のクラスはコンポーネント側の変更なしに
// 自動でテーマ色になる。個別のアニメーション・文言・タブ名/アプリ名だけをこのファイルのヘルパーで出し分ける

export type VisualMode =
  | "off"
  | "lobotomy"
  | "va11halla"
  | "persona5"
  | "natsuyasumi"
  | "claude"
  | "zen"
  | "terminal"
  | "adventurer"
  | "hub"
  | "library"
  | "powerpro"
  | "hayarigami"
  | "mountain"
  | "origin"
  | "home"
  | "todo";
export type ThemedMode =
  | "lobotomy"
  | "va11halla"
  | "persona5"
  | "natsuyasumi"
  | "claude"
  | "zen"
  | "terminal"
  | "adventurer"
  | "hub"
  | "library"
  | "powerpro"
  | "hayarigami"
  | "mountain"
  | "origin"
  | "home"
  | "todo";

const THEMED_MODES: ThemedMode[] = [
  "lobotomy",
  "va11halla",
  "persona5",
  "natsuyasumi",
  "claude",
  "zen",
  "terminal",
  "adventurer",
  "hub",
  "library",
  "powerpro",
  "hayarigami",
  "mountain",
  "origin",
  "home",
  "todo",
];

/** 保存されている文字列を、実在する演出テーマへ正規化する */
export function resolveVisualMode(raw: string): VisualMode {
  return (THEMED_MODES as string[]).includes(raw) ? (raw as VisualMode) : "off";
}

export function useVisualMode(): {
  mode: VisualMode;
  lobotomyMode: boolean;
  va11hallaMode: boolean;
  persona5Mode: boolean;
  natsuyasumiMode: boolean;
  claudeMode: boolean;
  zenMode: boolean;
  terminalMode: boolean;
  adventurerMode: boolean;
  hubMode: boolean;
  libraryMode: boolean;
  powerproMode: boolean;
  hayarigamiMode: boolean;
  mountainMode: boolean;
  originMode: boolean;
  homeMode: boolean;
  todoMode: boolean;
  themedMode: ThemedMode | null;
  // 色・形・アニメーションは常にthemedMode通りに適用される一方、
  // アプリ名・タブ名・バッジ文言・メッセージ等の「文言」だけは
  // この設定でオフにでき、その場合は通常の言い回しに戻る
  wordingEnabled: boolean;
  wordingMode: VisualMode; // appTitle/tabLabel用。wordingEnabled=falseなら常に"off"
  wordingThemedMode: ThemedMode | null; // riskBadgeLabel/runningLabel/overrunLabel用
} {
  const [raw] = useSetting("theme.visualMode", "off");
  const [wordingRaw] = useSetting("theme.applyWording", "true");
  const mode: VisualMode = (THEMED_MODES as string[]).includes(raw) ? (raw as VisualMode) : "off";
  const themedMode = mode === "off" ? null : (mode as ThemedMode);
  const wordingEnabled = wordingRaw !== "false";
  return {
    mode,
    lobotomyMode: mode === "lobotomy",
    va11hallaMode: mode === "va11halla",
    persona5Mode: mode === "persona5",
    natsuyasumiMode: mode === "natsuyasumi",
    claudeMode: mode === "claude",
    zenMode: mode === "zen",
    terminalMode: mode === "terminal",
    adventurerMode: mode === "adventurer",
    hubMode: mode === "hub",
    libraryMode: mode === "library",
    powerproMode: mode === "powerpro",
    hayarigamiMode: mode === "hayarigami",
    mountainMode: mode === "mountain",
    originMode: mode === "origin",
    homeMode: mode === "home",
    todoMode: mode === "todo",
    themedMode,
    wordingEnabled,
    wordingMode: wordingEnabled ? mode : "off",
    wordingThemedMode: wordingEnabled ? themedMode : null,
  };
}

// Claudeモードだけは色・文言に加えてタブ構成自体を絞り込む(他モードは全タブ表示のまま)。
// ToDoと案件を別のタブに分ける理由が薄いと判断し、「ワークスペース」1つに統合した。
// どちらも「いつかやること、任意でサブステップと期日を持つ」という同じ概念であり、
// タブを跨がずその場で計測を開始できる方がClaudeらしいという結論に至ったため
// 禅モードはさらに踏み込み、「今やるべき1件だけを見せる。他は見せない」という
// 引き算の思想そのものをタブ構成に反映する。ToDo・案件の一覧やレポート等は
// 意図的に隠す(データの追加・編集は他モードに切り替えて行う前提)
// ターミナルモードはClaude/禅とは正反対の方針(引き算ではなく足し算)のため、
// あえてここには追加しない。全タブをそのまま表示し、その上で「本日」タブの
// 中身だけを情報密度マシマシの管制室ダッシュボードに差し替える
// 冒険者モードは全タブを削ぎ落とすほどではないが、集計・ランキング/グラフ/ヒートマップ/
// 年表/残業分析の5タブは同じ実績データを別角度から見ているだけで役割が重なっており、
// RPGのキャラクターステータス画面のように1画面へ集約する方が自然と判断。
// グラフ/ヒートマップ/年表/残業分析の4タブを非表示にし、集計・ランキングタブの中身を
// AdventurerStatusSectionに丸ごと差し替えることで、実質的にその1画面へ統合する
// ハブモード: メモ・ToDo(マイデイ)・本日の作業を1つの自由配置キャンバスにまとめた
// 統合ボード(UnifiedBoardSection)を「本日の作業」タブの中身そのものにする。
// 全部の情報がこの1画面に集まる考え方のため、Claudeモードと同じくタブ構成も絞り込む。
// 統合ボードにはマイデイのToDoしか出ないため、全件一覧やサブタスク編集等をしたい時の
// ためにToDoタブ、個別編集(手書き・連結・チェックリスト等)のためにメモタブは残す
export const VISIBLE_TABS_BY_MODE: Partial<Record<ThemedMode, TabKey[]>> = {
  // Claudeモードは「作る/考える/振り返る/整える」の4面だけに絞る。
  // 集計・グラフ・ヒートマップ・残業分析・年表はどれも同じ実績を別角度から見ているが、
  // 数字を並べるだけでは読み手が結論を出す作業を丸ごと引き受けることになる。
  // そこでaggregationタブの中身をClaudeInsightsSectionに差し替え、
  // 「分析してから結論と根拠を出す」1画面に統合した
  claude: ["today", "aggregation", "report", "appearance", "link", "settings"],
  zen: ["today", "appearance", "link", "settings"],
  // ハブモードは統合ボードが主役だが、一覧をじっくり見たり項目を作ったりするための
  // タブは残す(ボードに置けるのは既にある項目だけなので、作る場所が無いと行き詰まる)
  hub: ["today", "todo", "projects", "memo", "report", "appearance", "link", "settings"],
  // 原点モードは元ブックの5枚のシート(メモ / 工程表 / 作業項目 / 集計 / 時間外集計)を
  // そのままタブにする。実績編集は元ブックで言えばセルを直接書き換える行為にあたるので残し、
  // グラフ・ヒートマップ・年表など当時のブックに無かった画面は出さない
  origin: ["today", "todo", "master", "aggregation", "overtime", "memo", "records", "appearance", "link", "settings"],
  adventurer: [
    "today",
    "todo",
    "projects",
    "master",
    "template",
    "gantt",
    "aggregation",
    "attention",
    "mandala",
    "memo",
    "report",
    "records",
    "appearance",
    "link",
    "settings",
  ],
};

// 森モードだけ、家庭モード管理タブ(🌲茂みへ隠す)でユーザー自身が個別にタブの
// 表示/非表示を選べるようにする。ここに挙げたタブは、隠すと元に戻す手段を失う
// (このタブ自体・モードを抜ける手段・設定・本日の作業)ため、常に対象から外す
export const HOME_TAB_TOGGLE_LOCKED: TabKey[] = ["today", "homeMaster", "appearance", "link", "settings"];

export function parseHiddenTabKeys(json: string): TabKey[] {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.filter((v): v is TabKey => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function serializeHiddenTabKeys(keys: TabKey[]): string {
  return JSON.stringify(keys);
}

export function visibleTabKeys(mode: VisualMode, allKeys: TabKey[], userHiddenKeys: TabKey[] = []): TabKey[] {
  const base = mode === "off" ? allKeys : (VISIBLE_TABS_BY_MODE[mode as ThemedMode] ?? allKeys);
  // 「茂みへ隠す」タブは、除外設定が意味を持つ森モード中だけ出す
  // (他のモードでは作業マスタタブから紛らわしくならないよう隠しておく)
  const withHomeMaster = mode === "home" ? base : base.filter((k) => k !== "homeMaster");
  if (mode !== "home" || userHiddenKeys.length === 0) return withHomeMaster;
  return withHomeMaster.filter((k) => HOME_TAB_TOGGLE_LOCKED.includes(k) || !userHiddenKeys.includes(k));
}

// 想定/予測に対する超過の度合い(実績が想定の何倍か)に応じて表示する階級バッジ。
// 数字が大きいほど危険度が高い。ratioは「実績 ÷ 想定」で渡す(1.0 = ちょうど想定通り)
export const RISK_TIERS_LOBOTOMY = [
  { threshold: 4, name: "ALEPH", level: 4 },
  { threshold: 2.5, name: "WAW", level: 3 },
  { threshold: 1.8, name: "HE", level: 2 },
  { threshold: 1.3, name: "TETH", level: 1 },
  { threshold: 1, name: "ZAYIN", level: 0 },
] as const;
// VA-11 HALL-A風: 注文(=作業)が捌ききれず溜まっていく様子をカクテル名になぞらえた階級
export const RISK_TIERS_VA11HALLA = [
  { threshold: 4, name: "BAD TOUCH", level: 4 },
  { threshold: 2.5, name: "MOONBLAST", level: 3 },
  { threshold: 1.8, name: "LAST CALL", level: 2 },
  { threshold: 1.3, name: "ON THE ROCKS", level: 1 },
  { threshold: 1, name: "REGULAR", level: 0 },
] as const;
// ペルソナ5風: 「予告状」を送りつけるまでの盛り上がりになぞらえた階級
export const RISK_TIERS_PERSONA5 = [
  { threshold: 4, name: "予告状", level: 4 },
  { threshold: 2.5, name: "覚醒", level: 3 },
  { threshold: 1.8, name: "総攻撃", level: 2 },
  { threshold: 1.3, name: "警告", level: 1 },
  { threshold: 1, name: "順調", level: 0 },
] as const;
// ぼくのなつやすみ風: 夏の天気の移り変わりになぞらえた、危機感の薄いのんびりした階級
export const RISK_TIERS_NATSUYASUMI = [
  { threshold: 4, name: "夕立警報", level: 4 },
  { threshold: 2.5, name: "入道雲", level: 3 },
  { threshold: 1.8, name: "セミしぐれ", level: 2 },
  { threshold: 1.3, name: "汗ばむ陽気", level: 1 },
  { threshold: 1, name: "そよ風", level: 0 },
] as const;
// Claudeモード: Claude自身の思考プロセスになぞらえた階級。予測を超えるほど
// 「考える時間」が伸びていく、というポジティブな言い回しにしている(危機感を煽らない)
export const RISK_TIERS_CLAUDE = [
  { threshold: 4, name: "要相談", level: 4 },
  { threshold: 2.5, name: "拡張思考中", level: 3 },
  { threshold: 1.8, name: "深く思考中", level: 2 },
  { threshold: 1.3, name: "やや長考", level: 1 },
  { threshold: 1, name: "順調", level: 0 },
] as const;
// 禅モード: 超過そのものを「危険」ではなく「まだそこに在る」という静かな事実として
// 言い換える。危機感を煽る言葉を一切使わない、最も穏やかな階級
export const RISK_TIERS_ZEN = [
  { threshold: 4, name: "まだそこに在る", level: 4 },
  { threshold: 2.5, name: "長く在る", level: 3 },
  { threshold: 1.8, name: "少し長い", level: 2 },
  { threshold: 1.3, name: "続いている", level: 1 },
  { threshold: 1, name: "凪", level: 0 },
] as const;

// ターミナルモード: 相場の急変を思わせる警戒段階。英字連呼+記号でアラート感を強める
export const RISK_TIERS_TERMINAL = [
  { threshold: 4, name: "SYSTEM OVERLOAD", level: 4 },
  { threshold: 2.5, name: "CRITICAL", level: 3 },
  { threshold: 1.8, name: "VOLATILE", level: 2 },
  { threshold: 1.3, name: "ELEVATED", level: 1 },
  { threshold: 1, name: "NOMINAL", level: 0 },
] as const;

// 冒険者風: RPGのダンジョン攻略になぞらえた、危機感よりワクワク感を煽る階級
export const RISK_TIERS_ADVENTURER = [
  { threshold: 4, name: "ぜんめつの危機", level: 4 },
  { threshold: 2.5, name: "ピンチ！", level: 3 },
  { threshold: 1.8, name: "強敵出現", level: 2 },
  { threshold: 1.3, name: "警戒", level: 1 },
  { threshold: 1, name: "平和", level: 0 },
] as const;

// ハブモード: 危機感を煽らず、盤面全体を見渡した際の状況把握そのものを言葉にした階級
export const RISK_TIERS_HUB = [
  { threshold: 4, name: "要再編成", level: 4 },
  { threshold: 2.5, name: "押され気味", level: 3 },
  { threshold: 1.8, name: "やや遅れ", level: 2 },
  { threshold: 1.3, name: "注意", level: 1 },
  { threshold: 1, name: "順調", level: 0 },
] as const;

// パワプロ風モード: 育成ゲームの「疲労・故障」警戒レベルになぞらえた階級
export const RISK_TIERS_POWERPRO = [
  { threshold: 4, name: "戦線離脱の危機", level: 4 },
  { threshold: 2.5, name: "故障の危険", level: 3 },
  { threshold: 1.8, name: "疲労が蓄積", level: 2 },
  { threshold: 1.3, name: "やや疲労気味", level: 1 },
  { threshold: 1, name: "絶好調", level: 0 },
] as const;

// 図書館モード: 図書館の督促・延滞のエスカレーションになぞらえた階級
export const RISK_TIERS_LIBRARY = [
  { threshold: 4, name: "回収不能本扱い", level: 4 },
  { threshold: 2.5, name: "督促状発送", level: 3 },
  { threshold: 1.8, name: "延滞警告", level: 2 },
  { threshold: 1.3, name: "返却期限間近", level: 1 },
  { threshold: 1, name: "貸出中", level: 0 },
] as const;

// 流行り神風モード: 都市伝説の「噂が広まり、やがて怪異として現れる」過程になぞらえた階級。
// 想定を超えれば超えるほど、その作業は「ただの噂」から「実体を持った怪異」へと近づく
export const RISK_TIERS_HAYARIGAMI = [
  { threshold: 4, name: "顕現", level: 4 },
  { threshold: 2.5, name: "浸食", level: 3 },
  { threshold: 1.8, name: "接触", level: 2 },
  { threshold: 1.3, name: "違和感", level: 1 },
  { threshold: 1, name: "噂", level: 0 },
] as const;

// 原点モード: 元ブックが予定外の行を赤く塗っていたことに寄せて、想定からのはみ出しを
// 「セルの色」の言葉で言い表す。数字が大きいほど、その行はブックの中で赤くなっていく
export const RISK_TIERS_ORIGIN = [
  { threshold: 4, name: "予定崩壊", level: 4 },
  { threshold: 2.5, name: "赤塗り", level: 3 },
  { threshold: 1.8, name: "予定外", level: 2 },
  { threshold: 1.3, name: "はみ出し", level: 1 },
  { threshold: 1, name: "予定内", level: 0 },
] as const;

export type RiskTier =
  | (typeof RISK_TIERS_LOBOTOMY)[number]
  | (typeof RISK_TIERS_VA11HALLA)[number]
  | (typeof RISK_TIERS_PERSONA5)[number]
  | (typeof RISK_TIERS_NATSUYASUMI)[number]
  | (typeof RISK_TIERS_CLAUDE)[number]
  | (typeof RISK_TIERS_ZEN)[number]
  | (typeof RISK_TIERS_TERMINAL)[number]
  | (typeof RISK_TIERS_ADVENTURER)[number]
  | (typeof RISK_TIERS_HUB)[number]
  | (typeof RISK_TIERS_LIBRARY)[number]
  | (typeof RISK_TIERS_POWERPRO)[number]
  | (typeof RISK_TIERS_HAYARIGAMI)[number]
  | (typeof RISK_TIERS_MOUNTAIN)[number]
  | (typeof RISK_TIERS_ORIGIN)[number]
  | (typeof RISK_TIERS_HOME)[number];

// 登山モード: 山の遭難リスクのエスカレーション。想定(コースタイム)から
// どれだけ離れているかを、行動時間の遅れがそのまま危険度になる山の言葉で表す
export const RISK_TIERS_MOUNTAIN = [
  { threshold: 4, name: "遭難", level: 4 },
  { threshold: 2.5, name: "ビバーク覚悟", level: 3 },
  { threshold: 1.8, name: "日没に追われる", level: 2 },
  { threshold: 1.3, name: "コースタイム超過", level: 1 },
  { threshold: 1, name: "順調な歩き", level: 0 },
] as const;

// 森モード(旧・家庭モード): 危機感を煽らず、森の天候の移ろいに見立てた階級にする
// (ぼくのなつやすみ風の天気階級と近い発想だが、より落ち着いたトーンにしてある)
export const RISK_TIERS_HOME = [
  { threshold: 4, name: "倒木注意", level: 4 },
  { threshold: 2.5, name: "嵐", level: 3 },
  { threshold: 1.8, name: "小雨", level: 2 },
  { threshold: 1.3, name: "曇り空", level: 1 },
  { threshold: 1, name: "そよ風", level: 0 },
] as const;

const RISK_TIERS_BY_MODE: Record<ThemedMode, readonly { threshold: number; name: string; level: number }[]> = {
  lobotomy: RISK_TIERS_LOBOTOMY,
  va11halla: RISK_TIERS_VA11HALLA,
  persona5: RISK_TIERS_PERSONA5,
  natsuyasumi: RISK_TIERS_NATSUYASUMI,
  claude: RISK_TIERS_CLAUDE,
  zen: RISK_TIERS_ZEN,
  terminal: RISK_TIERS_TERMINAL,
  adventurer: RISK_TIERS_ADVENTURER,
  hub: RISK_TIERS_HUB,
  library: RISK_TIERS_LIBRARY,
  powerpro: RISK_TIERS_POWERPRO,
  hayarigami: RISK_TIERS_HAYARIGAMI,
  mountain: RISK_TIERS_MOUNTAIN,
  origin: RISK_TIERS_ORIGIN,
  home: RISK_TIERS_HOME,
  todo: RISK_TIERS_ORIGIN,
};

export function getRiskTier(ratio: number, mode: ThemedMode): RiskTier {
  const tiers = RISK_TIERS_BY_MODE[mode];
  return (tiers.find((t) => ratio >= t.threshold) ?? tiers[tiers.length - 1]) as RiskTier;
}

// 階級バッジの共通クラス名・色クラスをまとめて返す(呼び出し側は<span>に展開するだけでよい)。
// 色自体はテーマごとにhtml[data-visual-mode]側で--accent-rgb / v11 / ppトークンが切り替わるため、
// ここではモードごとの「形」(角ばった箱 / ネオン枠 / ラベルシール / 査定ランクメダル等)だけを出し分ける
export function riskBadgeClasses(level: number, mode: ThemedMode): string {
  const shape =
    mode === "va11halla"
      ? "border-v11-pink/70 bg-v11-pink/20 text-v11-pink"
      : mode === "persona5"
        ? "border-2 border-alert bg-black/70 text-alert font-black uppercase"
        : mode === "natsuyasumi"
          ? "border-2 border-dashed border-alert/70 bg-alert/10 text-alert"
          : mode === "claude"
            ? "border-alert/40 bg-alert/10 text-alert font-bold"
            : mode === "zen"
              ? "border-transparent bg-transparent text-cream/50 font-normal"
              : mode === "terminal"
                ? "risk-badge-terminal border-alert bg-black/80 text-alert font-bold uppercase tracking-wider"
                : mode === "adventurer"
                  ? "border-2 border-alert bg-alert/15 text-alert font-bold"
                  : mode === "library"
                    ? "border border-dashed border-alert/70 bg-alert/10 text-alert font-bold"
                    : mode === "powerpro"
                      ? "border-2 border-alert bg-alert/15 text-alert font-black"
                      : mode === "hayarigami"
                        ? "risk-badge-hyr border-alert/80 bg-black/70 text-alert font-bold tracking-[0.2em]"
                        : mode === "origin"
                          ? "rounded-none border-alert/70 bg-alert/15 text-alert font-bold"
                          : mode === "home"
                            ? "border-alert/25 bg-alert/10 text-alert font-normal"
                            : "border-alert/70 bg-alert/20 text-alert";
  const roundness =
    mode === "claude" || mode === "zen" || mode === "adventurer" || mode === "powerpro" || mode === "home"
      ? "rounded-full px-2.5"
      : "rounded px-1.5";
  return `risk-badge risk-badge-${level} border ${roundness} py-0.5 text-[10px] font-bold ${shape}`;
}

// 文言表示がオフの時に使う、テーマに依存しないニュートラルな階級ラベル(レベル0〜4)
const NEUTRAL_TIER_LABELS = ["低", "やや高", "高", "警戒", "危険"];

export function riskBadgeLabel(tier: RiskTier, mode: ThemedMode | null): string {
  if (mode === null) return `危険度 ${NEUTRAL_TIER_LABELS[tier.level] ?? tier.level}`;
  if (mode === "va11halla") return tier.name;
  if (mode === "persona5") return tier.name;
  if (mode === "natsuyasumi") return tier.name;
  if (mode === "claude") return tier.name;
  if (mode === "zen") return tier.name;
  if (mode === "terminal") return `[${tier.name}]`;
  if (mode === "adventurer") return tier.name;
  if (mode === "library") return tier.name;
  if (mode === "powerpro") return tier.name;
  if (mode === "hayarigami") return `怪異度・${tier.name}`;
  if (mode === "home") return tier.name;
  if (mode === "origin") return tier.name;
  return `危険度 ${tier.name}`;
}

// 計測中/超過中カードのテーマ別アニメーションクラス。TodaySection/TodoSection/モーダル等で
// 「今アクティブなテーマに応じたカード演出クラス」を1回の関数呼び出しで得るためのヘルパー
const CARD_RUNNING_CLASS: Record<ThemedMode, string> = {
  lobotomy: "card-running",
  va11halla: "card-running-v11",
  persona5: "card-running-p5",
  natsuyasumi: "card-running-nat",
  claude: "card-running-claude",
  zen: "card-running-zen",
  terminal: "card-running-terminal",
  adventurer: "card-running-adv",
  hub: "card-running-claude",
  library: "card-running-lib",
  powerpro: "card-running-pp",
  hayarigami: "card-running-hyr",
  mountain: "card-running-mtn",
  origin: "card-running-claude",
  home: "card-running-forest",
  todo: "",
};
export function cardRunningClass(mode: ThemedMode): string {
  return CARD_RUNNING_CLASS[mode];
}

const CARD_OVERRUN_CLASS: Record<ThemedMode, string> = {
  lobotomy: "card-overrun",
  va11halla: "card-overrun-v11",
  persona5: "card-overrun-p5",
  natsuyasumi: "card-overrun-nat",
  claude: "card-overrun-claude",
  zen: "card-overrun-zen",
  terminal: "card-overrun-terminal",
  adventurer: "card-overrun-adv",
  hub: "card-overrun-claude",
  library: "card-overrun-lib",
  powerpro: "card-overrun-pp",
  hayarigami: "card-overrun-hyr",
  mountain: "card-overrun-mtn",
  origin: "card-overrun-claude",
  home: "card-overrun-forest",
  todo: "",
};
export function cardOverrunClass(mode: ThemedMode): string {
  return CARD_OVERRUN_CLASS[mode];
}

const HAZARD_BAR_CLASS: Record<ThemedMode, string> = {
  lobotomy: "hazard-bar",
  va11halla: "hazard-bar-v11",
  persona5: "hazard-bar-p5",
  natsuyasumi: "hazard-bar-nat",
  claude: "hazard-bar-claude",
  zen: "hazard-bar-zen",
  terminal: "hazard-bar-terminal",
  adventurer: "hazard-bar-adv",
  hub: "hazard-bar-claude",
  library: "hazard-bar-lib",
  powerpro: "hazard-bar-pp",
  hayarigami: "hazard-bar-hyr",
  mountain: "hazard-bar-mtn",
  origin: "hazard-bar-claude",
  home: "hazard-bar-forest",
  todo: "",
};
export function hazardBarClass(mode: ThemedMode): string {
  return HAZARD_BAR_CLASS[mode];
}

const GANTT_OVERRUN_CLASS: Record<ThemedMode, string> = {
  lobotomy: "gantt-bar-overrun",
  va11halla: "gantt-bar-overrun-v11",
  persona5: "gantt-bar-overrun-p5",
  natsuyasumi: "gantt-bar-overrun-nat",
  claude: "gantt-bar-overrun-claude",
  zen: "gantt-bar-overrun-zen",
  terminal: "gantt-bar-overrun-terminal",
  adventurer: "gantt-bar-overrun-adv",
  hub: "gantt-bar-overrun-claude",
  library: "gantt-bar-overrun-lib",
  powerpro: "gantt-bar-overrun-pp",
  hayarigami: "gantt-bar-overrun-hyr",
  mountain: "gantt-bar-overrun-mtn",
  origin: "gantt-bar-overrun-claude",
  // 森は縞の動きを止め、落ち着いた警告色の帯にする(地の bg-alert は呼び出し側で外す)
  home: "bg-alert/80 ring-1 ring-alert/40",
  todo: "bg-alert/80 ring-1 ring-alert/40",
};
export function ganttOverrunClass(mode: ThemedMode): string {
  return GANTT_OVERRUN_CLASS[mode];
}

// va11hallaだけ固定のネオン色(v11-pink)を使う一方、他の5テーマは--accent-rgbが
// テーマごとに差し替わっているtext-alertでそのまま正しい色になる、という非対称性を
// 吸収するための強調テキスト色ヘルパー
export function emphasisTextClass(mode: ThemedMode): string {
  return mode === "va11halla" ? "text-v11-pink" : "text-alert";
}

// テーマの世界観に合わせた「計測中」表示ラベル。modeがnull(文言オフ)の時は通常表記
export function runningLabel(mode: ThemedMode | null): string {
  if (mode === "va11halla") return "営業中";
  if (mode === "persona5") return "潜入中";
  if (mode === "natsuyasumi") return "観察中";
  if (mode === "lobotomy") return "計測中";
  if (mode === "claude") return "実行中";
  if (mode === "zen") return "今、ここ";
  if (mode === "terminal") return "● LIVE";
  if (mode === "adventurer") return "ぼうけん中";
  if (mode === "library") return "貸出中";
  if (mode === "powerpro") return "練習中";
  if (mode === "hayarigami") return "調査中";
  if (mode === "origin") return "計測中";
  if (mode === "home") return "森の中";
  return "計測中";
}

// テーマの世界観に合わせた「予測超過」表示ラベル。modeがnull(文言オフ)の時は通常表記
export function overrunLabel(mode: ThemedMode | null): string {
  if (mode === "va11halla") return "⚡ 稼働中・時間超過";
  if (mode === "persona5") return "🔴 潜入時間・超過警告";
  if (mode === "natsuyasumi") return "🌻 予定より長引き中";
  if (mode === "claude") return "🧠 拡張思考中・想定超過";
  if (mode === "zen") return "まだ、そこに在ります";
  if (mode === "terminal") return "▲ THRESHOLD BREACH";
  if (mode === "adventurer") return "⚔️ 激闘中・想定を超過";
  if (mode === "library") return "📚 延滞中・返却期限超過";
  if (mode === "powerpro") return "💦 疲労蓄積・練習過多";
  if (mode === "hayarigami") return "🩸 怪異接触・想定を超過";
  if (mode === "origin") return "■ 想定時間を超過（赤）";
  if (mode === "home") return "🌿 想定より長く森にいます";
  return "⚠ 計測中・予測超過";
}

// 作業完了ポップアップの見出しに使う、テーマの世界観に合わせた「完了」表示ラベル。
// modeがnull(文言オフ)の時は通常表記
export function completionLabel(mode: ThemedMode | null): string {
  if (mode === "va11halla") return "会計完了";
  if (mode === "persona5") return "予告どおり、成功";
  if (mode === "natsuyasumi") return "できた！";
  if (mode === "lobotomy") return "収容完了";
  if (mode === "claude") return "完了しました";
  if (mode === "zen") return "終えた";
  if (mode === "terminal") return "TASK COMPLETE";
  if (mode === "adventurer") return "討伐した！";
  if (mode === "library") return "返却完了";
  if (mode === "powerpro") return "練習完了！";
  if (mode === "hayarigami") return "怪異、解決";
  if (mode === "origin") return "K列に 1";
  if (mode === "home") return "森を抜けました";
  return "完了しました";
}

// ===== アプリ名・タブ名の丸ごと差し替え =====
// 見た目や色だけでなく、アプリそのものの「名乗り」までテーマの世界観に合わせて変える。
// 「工程表」というアプリ名自体、タブの並びや呼び方も、選んだテーマの中の人物になりきったような
// 名称に総入れ替えする(データ構造やタブのkeyは不変、表示ラベルだけが変わる)

export const APP_TITLE_BY_MODE: Record<ThemedMode, string> = {
  lobotomy: "収容記録簿",
  va11halla: "営業日誌",
  persona5: "予告状ノート",
  natsuyasumi: "なつやすみの しゅくだい",
  claude: "Claude",
  zen: "今",
  terminal: "CTRL_ROOM",
  adventurer: "ぼうけんの書",
  hub: "統合ボード",
  library: "書庫",
  powerpro: "育成選手名鑑",
  hayarigami: "怪異調査ファイル",
  mountain: "登攀記録",
  origin: "工程表.xlsm",
  home: "森のログ",
  todo: "工程表",
};

export function appTitle(mode: VisualMode): string {
  return mode === "off" ? "工程表" : APP_TITLE_BY_MODE[mode];
}

export type TabKey =
  | "today"
  | "todo"
  | "projects"
  | "master"
  | "homeMaster"
  | "template"
  | "gantt"
  | "aggregation"
  | "charts"
  | "heatmap"
  | "attention"
  | "overtime"
  | "yearlyChart"
  | "mailStats"
  | "mandala"
  | "memo"
  | "board"
  | "observatory"
  | "report"
  | "records"
  | "appearance"
  | "link"
  | "settings";

export const TAB_LABELS_BY_MODE: Record<ThemedMode, Record<TabKey, string>> = {
  lobotomy: {
    today: "本日の収容作業",
    todo: "未処理命令",
    projects: "契約対象",
    master: "個体図鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別作業指令",
    gantt: "観測記録",
    aggregation: "業績評定",
    charts: "統計解析",
    heatmap: "異常分布図",
    attention: "異常個体リスト",
    overtime: "深夜稼働記録",
    yearlyChart: "年次記録",
    mailStats: "メールの記録",
    mandala: "目標統制盤",
    memo: "職員日誌",
    board: "統合作戦盤",
    observatory: "観測施設",
    report: "日次・週次・月次報告書",
    records: "記録の改竄",
    appearance: "運用形態選択",
    link: "AI連携",
    settings: "管理局設定",
  },
  va11halla: {
    today: "本日のオーダー",
    todo: "伝票",
    projects: "常連客リスト",
    master: "メニュー表",
    homeMaster: "家庭モード管理",
    template: "曜日別シフト",
    gantt: "営業記録",
    aggregation: "売上ランキング",
    charts: "経営グラフ",
    heatmap: "混雑ヒートマップ",
    attention: "クレーム一覧",
    overtime: "深夜営業分析",
    yearlyChart: "年間営業記録",
    mailStats: "メールの記録",
    mandala: "夢のメニュー構想",
    memo: "バーのメモ帳",
    board: "カウンター全景",
    observatory: "店内モニタ",
    report: "日次・週次・月次売上報告",
    records: "伝票の修正",
    appearance: "営業形態選択",
    link: "AI連携",
    settings: "バーの設定",
  },
  persona5: {
    today: "本日の潜入計画",
    todo: "計画メモ",
    projects: "協力者リスト",
    master: "ペルソナ図鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別ルーティン",
    gantt: "行動記録",
    aggregation: "成果ランキング",
    charts: "分析グラフ",
    heatmap: "警戒レベル分布",
    attention: "警戒対象リスト",
    overtime: "深夜潜入記録",
    yearlyChart: "年間活動記録",
    mailStats: "メールの記録",
    mandala: "野望達成マンダラ",
    memo: "作戦ノート",
    board: "アジトの作戦盤",
    observatory: "怪盗の観測室",
    report: "怪盗団 日報・週報・月報",
    records: "記録の書き換え",
    appearance: "変装",
    link: "AI連携",
    settings: "アジト設定",
  },
  natsuyasumi: {
    today: "今日の日記",
    todo: "しゅくだい",
    projects: "自由研究",
    master: "道具箱",
    homeMaster: "家庭モード管理",
    template: "時間割",
    gantt: "生活記録表",
    aggregation: "がんばり表",
    charts: "観察グラフ",
    heatmap: "お天気マップ",
    attention: "先生からのお便り",
    overtime: "がんばりすぎ度チェック",
    yearlyChart: "夏の思い出年表",
    mailStats: "メールの記録",
    mandala: "めあてシート",
    memo: "らくがき帳",
    board: "自由帳",
    observatory: "じゆうけんきゅう",
    report: "今日・週・月のふりかえり",
    records: "日記の書き直し",
    appearance: "きせかえ",
    link: "AI連携",
    settings: "ふでばこ",
  },
  claude: {
    today: "ワークスペース",
    todo: "タスク",
    projects: "案件",
    master: "スキル",
    homeMaster: "家庭モード管理",
    template: "ルーティン",
    gantt: "タイムライン",
    aggregation: "インサイト",
    charts: "アナリティクス",
    heatmap: "集中度マップ",
    attention: "要フォロー",
    overtime: "負荷チェック",
    yearlyChart: "年間ふりかえり",
    mailStats: "メールの記録",
    mandala: "ゴールマップ",
    memo: "メモ",
    board: "ボード",
    observatory: "観測所",
    report: "レポート",
    records: "ログ編集",
    appearance: "モード選択",
    link: "AI連携",
    settings: "設定",
  },
  // 禅モードは「今」タブと「設定」タブしか表示しないため、他のラベルは
  // 実質使われないが、Record<TabKey, string>を満たすため静かな言い回しで埋めておく
  zen: {
    today: "今",
    todo: "こと",
    projects: "つづくこと",
    master: "積み重ね",
    homeMaster: "家庭モード管理",
    template: "週の型",
    gantt: "歩み",
    aggregation: "積算",
    charts: "流れ",
    heatmap: "濃淡",
    attention: "気にかかること",
    overtime: "根を詰めた日",
    yearlyChart: "一年",
    mailStats: "メールの記録",
    mandala: "願い",
    memo: "書きつけ",
    board: "見渡す場",
    observatory: "観照",
    report: "ふりかえり",
    records: "記録",
    appearance: "衣替え",
    link: "AI連携",
    settings: "設定",
  },
  // ターミナルモード: 引き算の禅モードとは正反対に、あらゆるタブを証券端末/管制室の
  // モニター名になぞらえた英字表記に置き換える(タブ数自体は絞らず全部出す)
  terminal: {
    today: "DASHBOARD",
    todo: "QUEUE",
    projects: "POSITIONS",
    master: "INSTRUMENTS",
    homeMaster: "家庭モード管理",
    template: "SCHEDULE",
    gantt: "TIMELINE",
    aggregation: "RANKINGS",
    charts: "ANALYTICS",
    heatmap: "HEATMAP",
    attention: "ALERTS",
    overtime: "OVERLOAD",
    yearlyChart: "ARCHIVE",
    mailStats: "メールの記録",
    mandala: "OBJECTIVES",
    memo: "NOTES",
    board: "OVERVIEW",
    observatory: "OBSERVATORY",
    report: "DIGEST",
    records: "LEDGER",
    appearance: "MODE SELECT",
    link: "AI連携",
    settings: "CONFIG",
  },
  // 冒険者風: RPGの世界に丸ごとなりきったタブ名。危機感より冒険のワクワク感を強調する。
  // aggregationは、非表示にしたcharts/heatmap/yearlyChart/overtimeの内容も
  // まとめて引き受けるステータス画面になるため、ランキングだけでなく通算戦績・
  // 危険度マップ・年代記まで含む名称にしている
  adventurer: {
    today: "本日のクエスト",
    todo: "クエスト帳",
    projects: "大冒険",
    master: "モンスター図鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別しゅぎょう",
    gantt: "冒険の記録",
    aggregation: "冒険者ステータス",
    charts: "強さのグラフ",
    heatmap: "危険度マップ",
    attention: "要注意モンスター",
    overtime: "夜更かし警報",
    yearlyChart: "冒険の年代記",
    mailStats: "メールの記録",
    mandala: "目標の魔法陣",
    memo: "冒険メモ",
    board: "冒険の作戦盤",
    observatory: "天文台",
    report: "日々・週間・月間の冒険記",
    records: "記録の書き換え",
    appearance: "転職",
    link: "AI連携",
    settings: "冒険の設定",
  },
  // ハブモード: 「本日の作業」タブの中身そのものが統合ボード(メモ・ToDo・本日の作業を
  // 1画面にまとめた自由配置キャンバス)になるため、他のタブは絞り込んで表示しない
  // (実際に出るのはtoday/memo/report/settingsのみ。それ以外は静かな言い回しで埋めておく)
  hub: {
    today: "統合ボード",
    todo: "ToDo",
    projects: "案件",
    master: "作業マスタ",
    homeMaster: "家庭モード管理",
    template: "曜日別テンプレート",
    gantt: "ガントチャート",
    aggregation: "集計・ランキング",
    charts: "グラフ",
    heatmap: "ヒートマップ",
    attention: "要注意リスト",
    overtime: "残業分析",
    yearlyChart: "年表",
    mailStats: "メールの記録",
    mandala: "マンダラチャート",
    memo: "メモ",
    board: "統合ボード",
    observatory: "観測所",
    report: "レポート",
    records: "実績編集",
    appearance: "モード選択",
    link: "AI連携",
    settings: "設定",
  },
  // 図書館モード: 「本日の作業」画面の操作感自体をカード目録風のスワイプ・書架演出に
  // 変えるモード。タブは絞り込まず、名称だけ図書館の用語になぞらえる
  library: {
    today: "本日の貸出",
    todo: "予約票",
    projects: "特別コレクション",
    master: "蔵書目録",
    homeMaster: "家庭モード管理",
    template: "曜日別開館予定",
    gantt: "貸出記録",
    aggregation: "貸出統計",
    charts: "利用グラフ",
    heatmap: "混雑分布図",
    attention: "延滞リスト",
    overtime: "夜間開館記録",
    yearlyChart: "年鑑",
    mailStats: "メールの記録",
    mandala: "選書計画",
    memo: "メモカード",
    board: "閲覧室",
    observatory: "天体観測室",
    report: "日報・週報・月報",
    records: "台帳の訂正",
    appearance: "館内モード選択",
    link: "AI連携",
    settings: "司書設定",
  },
  // パワプロ風モード: 育成ゲームの選手育成画面になぞらえたモード。「本日の作業」タブが
  // 練習メニュー選択画面そのものに総入れ替えされる(PowerproTrainingSection)
  powerpro: {
    today: "練習メニュー",
    todo: "スカウトリスト",
    projects: "契約案件",
    master: "選手名鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別練習計画",
    gantt: "練習日誌",
    aggregation: "成績ランキング",
    charts: "成績グラフ",
    heatmap: "疲労分布図",
    attention: "要注意選手リスト",
    overtime: "夜間自主練分析",
    yearlyChart: "選手年鑑",
    mailStats: "メールの記録",
    mandala: "目標設定シート",
    memo: "メモ帳",
    board: "作戦ボード",
    observatory: "スコアラー室",
    report: "日誌・週間・月間成績",
    records: "成績の訂正",
    appearance: "モード選択",
    link: "AI連携",
    settings: "監督設定",
  },
  hayarigami: {
    today: "本日の調査",
    todo: "未解決の噂",
    projects: "継続捜査事件",
    master: "怪異名鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別 巡回ルート",
    gantt: "時系列 捜査記録",
    aggregation: "怪異別 遭遇統計",
    charts: "統計解析",
    heatmap: "怪異出現マップ",
    attention: "危険指定の怪異",
    overtime: "深夜帯の遭遇記録",
    yearlyChart: "年次 怪異記録",
    mailStats: "メールの記録",
    mandala: "調査方針マンダラ",
    memo: "捜査メモ",
    board: "捜査本部ボード",
    observatory: "観測記録室",
    report: "日次・週次・月次 捜査報告書",
    records: "供述の訂正",
    appearance: "捜査モード選択",
    link: "AI連携",
    settings: "捜査環境設定",
  },
  // 原点モード: 元ブック「工程表.xlsm」のシート見出しをそのままタブ名にする。
  // 実際に出るのは 工程表 / やることリスト / 作業項目 / 集計 / 時間外集計 / メモ /
  // 実績編集 / モード選択 / 設定 の9枚(当時のブックに無かった画面は出さない)
  origin: {
    today: "工程表",
    todo: "やることリスト",
    projects: "案件",
    master: "作業項目",
    homeMaster: "家庭モード管理",
    template: "曜日別テンプレート",
    gantt: "時間軸",
    aggregation: "集計",
    charts: "グラフ",
    heatmap: "ヒートマップ",
    attention: "要注意リスト",
    overtime: "時間外集計",
    yearlyChart: "年表",
    mailStats: "メールの記録",
    mandala: "マンダラチャート",
    memo: "メモ",
    board: "統合ボード",
    observatory: "観測所",
    report: "日報・週報・月報",
    records: "実績編集",
    appearance: "モード選択",
    link: "AI連携",
    settings: "設定",
  },
  mountain: {
    today: "本日の行程",
    todo: "登山計画",
    projects: "登攀中の山",
    master: "ルート図鑑",
    homeMaster: "家庭モード管理",
    template: "曜日別の行程",
    gantt: "行動記録",
    aggregation: "登頂記録",
    charts: "標高グラフ",
    heatmap: "気象図",
    attention: "危険箇所",
    overtime: "日没後の行動",
    yearlyChart: "年間山行記録",
    mailStats: "メールの記録",
    mandala: "計画書",
    memo: "山日記",
    board: "作戦テーブル",
    observatory: "山岳観測所",
    report: "山行報告書",
    records: "行動記録の訂正",
    appearance: "登山スタイル選択",
    link: "AI連携",
    settings: "装備と設定",
  },
  // 森モード(旧・家庭モード): 深い森の中で記録をつける管理人、という世界観でタブ名を
  // 総入れ替えする。危機感を煽らないよう、階級・完了演出と同じく穏やかな言い回しにしてある
  home: {
    today: "今日の足あと",
    todo: "芽吹きの種",
    projects: "育てている木",
    master: "樹木図鑑",
    homeMaster: "茂みへ隠す",
    template: "週の巡り",
    gantt: "生育の記録",
    aggregation: "実りの集計",
    charts: "茂りグラフ",
    heatmap: "群生マップ",
    attention: "枯れかけリスト",
    overtime: "夜の手入れ",
    yearlyChart: "年輪の記録",
    mailStats: "メールの記録",
    mandala: "若木の計画",
    memo: "木の葉メモ",
    board: "森の全景",
    observatory: "森の観測小屋",
    report: "季節だより",
    records: "年輪の書き直し",
    appearance: "植生を選ぶ",
    link: "AI連携",
    settings: "手入れ道具",
  },
  // ToDoモードは呼び名を変えない(tabLabelは空のとき通常の名前に戻る)
  todo: {} as Record<TabKey, string>,
};

export function tabLabel(key: string, mode: VisualMode, fallback: string): string {
  if (mode === "off") return fallback;
  const table = TAB_LABELS_BY_MODE[mode];
  return (table as Record<string, string>)[key] ?? fallback;
}

// タブの既定(演出テーマなし)の名前と並び順。app/page.tsxのタブバーが唯一の
// 情報源になるとテーマ側から参照できないため、ここを両者共通の情報源にする。
// 森モード管理タブの「見せる木を選ぶ」のように、テーマの文言をオフにした際
// 何に戻すべきかを知る必要がある場所でも使う
export const PLAIN_TAB_LABELS: Record<TabKey, string> = {
  today: "本日の作業",
  todo: "ToDo",
  projects: "案件",
  master: "作業マスタ",
  homeMaster: "家庭モード管理",
  template: "曜日別テンプレート",
  gantt: "ガントチャート",
  aggregation: "集計・ランキング",
  charts: "グラフ",
  heatmap: "ヒートマップ",
  attention: "要注意リスト",
  overtime: "残業分析",
  yearlyChart: "年表",
  mailStats: "メールの記録",
  mandala: "マンダラチャート",
  memo: "メモ",
  board: "統合ボード",
  observatory: "観測所",
  report: "日報・週報・月報",
  records: "実績編集",
  appearance: "モード選択",
  link: "AI連携",
  settings: "設定",
};
