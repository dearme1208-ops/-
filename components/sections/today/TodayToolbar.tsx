"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { computeGrowthStage } from "@/lib/growth";
import { DEFAULT_IMPORT_DAYS } from "@/lib/icsImport";
import type { ThemedMode } from "@/lib/theme";
import { formatHms } from "@/lib/time";
import { useSetting } from "@/lib/settings";
import Icon from "@/components/ui/Icon";
import MiniWindow from "@/components/MiniWindow";
import GrowthTree, { treeStageFromGrowthIndex } from "@/components/ui/GrowthTree";
import type { WeekdayAverage } from "@/lib/weekday";
import { openQuickCapture } from "@/lib/quickCapture";
import { openHistory, openSearch } from "@/lib/globalPanels";

// 「簡易表示（アイコンのみ）」設定のON/OFFで、アイコンだけのボタンと文言付きのボタンを
// 出し分ける。ボタンを1つ足すたびに両方の形を書かなくて済むよう、ここにまとめている
function ModeButton({
  simple,
  icon,
  label,
  title,
  ariaLabel,
  danger,
  primary,
  compact,
  onClick,
}: {
  simple: boolean;
  /** 簡易表示で出すアイコン */
  icon: ReactNode;
  /** 通常表示で出す文言(アイコン込み) */
  label: ReactNode;
  /** 簡易表示のツールチップ */
  title: string;
  /** 簡易表示の読み上げ名。省略時はtitle */
  ariaLabel?: string;
  danger?: boolean;
  /** 「いま」の操作(突発作業)。塗りつぶしで目立たせる */
  primary?: boolean;
  /** 2段目の補助の操作。小さめにして、狭い画面では1行の横スクロールに収める */
  compact?: boolean;
  onClick: () => void;
}) {
  const base = danger ? "btn-pill-danger" : primary ? "btn-pill" : "btn-pill-outline";
  return simple ? (
    <button className={`${base} shrink-0 px-3 py-2 text-base`} onClick={onClick} title={title} aria-label={ariaLabel ?? title}>
      {icon}
    </button>
  ) : (
    <button className={`${base} shrink-0 whitespace-nowrap ${compact ? "px-3 py-2 text-xs sm:py-1.5" : "text-sm"}`} onClick={onClick}>
      {label}
    </button>
  );
}

/** 用途ごとのまとまり。下に小さく見出しを添え、まとまりの間は細い縦線で区切る。
 *  狭い画面では見出しを出さない(ボタンの行が2段になり、本文が下へ押されていた)。グループ名はaria-labelに残す */
function ToolGroup({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={caption} className="flex shrink-0 flex-col items-center gap-0.5">
      <div className="flex items-center gap-1.5">{children}</div>
      <span aria-hidden="true" className="hidden text-[10px] leading-none tracking-wider text-cream/60 sm:inline">{caption}</span>
    </div>
  );
}
const GroupDivider = () => <span aria-hidden="true" className="mx-1 w-px sm:mb-3 shrink-0 self-stretch bg-cream/15" />;

export interface TodayToolbarProps {
  date: string;
  simpleButtons: boolean;
  themedMode: ThemedMode | null;
  streakDays: number;
  growthStageEnabled: boolean;
  todayTotalSeconds: number;
  sameWeekdayAvg: WeekdayAverage | null;
  reflectionAnsweredToday: boolean;
  hasTasks: boolean;
  voice: {
    available: boolean;
    listening: boolean;
    handsFree: boolean;
    onToggle: () => void;
  };
  showScheduleCsvTools: boolean;
  onTrouble: () => void;
  onAddTask: () => void;
  onDayPlan: () => void;
  onTomorrowDraft: () => void;
  onTimebox: () => void;
  onReflection: () => void;
  /** 埋めた方がよい所(記録のない時間・長すぎる計測)の数 */
  onDownloadScheduleTemplate: () => void;
  onImportScheduleFile: (file: File) => void;
  onRegenerate: () => void;
  /** 見ている日(過去の日を見ている時だけ date と違う) */
  viewDate?: string;
  /** 前日・翌日へ(翌日は今日まで) */
  onShiftDay?: (delta: -1 | 1) => void;
  onToday?: () => void;
}

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];
/** "2026-11-22" → "11/22（日）" */
export function shortDateLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAY_JA[d.getDay()]}）`;
}

/** 見出し横の小さな日付の切り替え(◀ 前日 / 日付 / 翌日 ▶ / 今日へ)。どの日を見ていたかは覚えない(開けば今日) */
function DayNav({ viewDate, isPast, onShiftDay, onToday }: { viewDate: string; isPast: boolean; onShiftDay: (d: -1 | 1) => void; onToday: () => void }) {
  return (
    <div role="group" aria-label="表示する日" className="flex items-center gap-1 text-xs" data-testid="today-day-nav">
      <button className="btn-pill-outline whitespace-nowrap px-2.5 py-1 text-xs" onClick={() => onShiftDay(-1)} aria-label="前日">
        ◀ 前日
      </button>
      <span className="num whitespace-nowrap px-1 text-cream/80">{shortDateLabel(viewDate)}</span>
      <button
        className="btn-pill-outline whitespace-nowrap px-2.5 py-1 text-xs"
        onClick={() => onShiftDay(1)}
        disabled={!isPast}
        aria-label="翌日"
      >
        翌日 ▶
      </button>
      {isPast && (
        <button className="btn-pill whitespace-nowrap px-2.5 py-1 text-xs" onClick={onToday}>
          今日へ
        </button>
      )}
    </div>
  );
}

// 本日の作業リストの見出し(日付・連続日数・育成度・同曜日比)と、右側の操作ボタン群
export default function TodayToolbar(props: TodayToolbarProps) {
  const { date, simpleButtons: simple, todayTotalSeconds, sameWeekdayAvg, voice } = props;
  const viewDate = props.viewDate ?? date;
  const isPast = viewDate !== date;
  const scheduleFileInputRef = useRef<HTMLInputElement>(null);
  // たまにしか使わない操作(予定の取り込み・テンプレートでの作り直し)は「その他」に畳む。
  // スマホでは9個のボタンが作業リストの前に約260pxも並び、リストが下へ押し出されていた
  const [moreOpenStr, setMoreOpenStr] = useSetting("today.toolbarMoreOpen", "false");
  const moreOpen = moreOpenStr === "true";
  // 操作の列の右端フェード(globals.css の .scroll-fade-right)を、最後までスクロールしたら消す。
  // スクロールのたびに再描画しないよう、state ではなく要素の data 属性を直接書き換える
  const subRowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = subRowRef.current;
    if (!el) return;
    const update = () => {
      const atEnd = el.scrollWidth - el.clientWidth - el.scrollLeft <= 4;
      el.dataset.atEnd = atEnd ? "true" : "false";
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    // ボタンの増減(音声操作の有無・簡易表示の切り替え)や画面の回転でも、はみ出すかどうかが変わる
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  return (
    // 右のボタン群が多いので、狭い画面では折り返して段を分ける。折り返しがないと
    // 見出し側が押し潰されて「2026-」「09-06」「の作業」「リスト」の4行になっていた
    <div className="flex flex-wrap items-center justify-between gap-2">
      {/* today-head: スマホの幅では見出し横の札を大きい札(data-size="lg")からふつうの大きさに戻す(globals.css)。
          大きいままだと 390px で札が見出しの下の段へ回り込んでいた */}
      <div className="today-head flex flex-wrap items-center gap-2">
        <h2 className="font-display text-lg font-bold whitespace-nowrap">{viewDate} の作業リスト</h2>
        {props.onShiftDay && props.onToday && <DayNav viewDate={viewDate} isPast={isPast} onShiftDay={props.onShiftDay} onToday={props.onToday} />}
        {!isPast && props.streakDays > 0 && (
          <span className="chip" data-size="lg" data-tone="accent" title="実績が記録されている連続日数">
            <Icon emoji="🔥" /> 連続{props.streakDays}日
          </span>
        )}
        {!isPast &&
          props.growthStageEnabled &&
          todayTotalSeconds > 0 &&
          (() => {
            const { stage, index } = computeGrowthStage(props.themedMode, todayTotalSeconds);
            const growthTitle = `本日の作業時間(${formatHms(todayTotalSeconds)})に応じた育成度`;
            // 森モードは札の絵文字の代わりに「今日の木」を立てる。札の枠は付けず、横幅は元の札より広げない
            // (390px で見出しと1行に収めるため)。木は上下に少しはみ出させ、行の高さを増やしすぎない
            if (props.themedMode === "home") {
              return (
                <span className="inline-flex shrink-0 items-end gap-0.5 whitespace-nowrap text-xs font-semibold text-cream/85" title={growthTitle}>
                  <GrowthTree stage={treeStageFromGrowthIndex(index)} size={36} label={stage.label} className="-my-2" />
                  <span className="pb-px">{stage.label}</span>
                </span>
              );
            }
            return (
              <span
                className="chip"
                data-size="lg"
                title={growthTitle}
              >
                {/* 対応する線画が無い段階(🌰 など)は Icon が絵文字のまま出す */}
                <Icon emoji={stage.icon} /> {stage.label}
              </span>
            );
          })()}
        {!isPast && todayTotalSeconds > 0 && sameWeekdayAvg && sameWeekdayAvg.dayCount >= 2 && (
          <span
            className="chip num today-weekday-compare"
            data-size="lg"
            title={`過去の${sameWeekdayAvg.label}曜日${sameWeekdayAvg.dayCount}日分の平均との比較`}
          >
            {sameWeekdayAvg.label}曜平均比{" "}
            {todayTotalSeconds >= sameWeekdayAvg.avgSeconds ? "+" : "-"}
            {Math.round((Math.abs(todayTotalSeconds - sameWeekdayAvg.avgSeconds) / sameWeekdayAvg.avgSeconds) * 100)}%
          </span>
        )}
      </div>
      {/* 操作は横1列にまとめ、用途ごとに区切る(いま / メモ / 段取り / ふりかえり)。
          以前は「いま」の2つを1段目、ほかを2段目に分けていたが、2段だと計測中の作業が下へ押し出される。
          区別は段ではなく、細い区切り線と小さな見出し、「いま」だけ塗りつぶしにすることで付ける。
          狭い画面では1行の横スクロール(よく使う「いま」が左端) */}
      {/* 過去の日を見ている間は、今日の操作(追加・トラブル・段取りなど)は出さない */}
      <div className={`flex w-full flex-col gap-2 sm:w-auto ${isPast ? "hidden" : ""}`}>
      <div
        ref={subRowRef}
        className="scroll-fade-right -mx-1 flex items-start gap-1.5 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible"
        data-testid="today-toolbar-sub"
      >
        <ToolGroup caption="いま">
          <ModeButton simple={simple} compact danger icon={<Icon emoji="⚡" />} label={<><Icon emoji="⚡" /> トラブル発生</>} title="トラブル発生" onClick={props.onTrouble} />
          <ModeButton simple={simple} compact primary icon={<Icon emoji="➕" />} label={<><Icon emoji="+" /> 作業を追加</>} title="作業を追加" onClick={props.onAddTask} />
          <MiniWindow className="btn-pill-outline hidden whitespace-nowrap px-3 py-1.5 text-xs sm:inline-flex sm:items-center sm:gap-1" />
        </ToolGroup>
        <GroupDivider />
        <ToolGroup caption="メモ">
          <ModeButton simple={simple} compact icon={<Icon emoji="✏️" />} label={<><Icon emoji="✏️" /> ひとこと</>} title="思いついたことを1行で入れる(キーボードの / でも開きます)" ariaLabel="ひとこと入力" onClick={() => openQuickCapture()} />
          <ModeButton simple={simple} compact icon={<Icon emoji="🔍" />} label={<><Icon emoji="🔍" /> さがす</>} title="ToDo・案件・実績・メモをまとめて探す" ariaLabel="さがす" onClick={() => openSearch()} />
        </ToolGroup>
        <GroupDivider />
        <ToolGroup caption="段取り">
          <ModeButton simple={simple} compact icon={<Icon emoji="🧭" />} label={<><Icon emoji="🧭" /> 今日の段取り</>} title="今日の段取りを提案" onClick={props.onDayPlan} />
          <ModeButton simple={simple} compact icon={<Icon emoji="🗓" />} label={<><Icon emoji="🗓" /> 明日の下書き</>} title="明日の下書きを作る" onClick={props.onTomorrowDraft} />
          <ModeButton
            simple={simple}
            icon={<Icon emoji="⏱" />}
            compact
            label={<><Icon emoji="⏱" /> 時間割</>}
            title="作業ごとに時間の枠を決める(タイムボックス)"
            ariaLabel="時間割を作る"
            onClick={props.onTimebox}
          />
        </ToolGroup>
        <GroupDivider />
        <ToolGroup caption="ふりかえり">
          <ModeButton
            simple={simple}
            compact
            icon={<><Icon emoji="🌙" />{props.reflectionAnsweredToday ? "✓" : ""}</>}
            label={<><Icon emoji="🌙" /> {props.reflectionAnsweredToday ? "振り返り済み" : "終業の振り返り"}</>}
            title={props.reflectionAnsweredToday ? "終業の振り返り(回答済み)" : "終業の振り返り"}
            ariaLabel="終業の振り返り"
            onClick={props.onReflection}
          />
          <ModeButton simple={simple} compact icon={<Icon emoji="🕘" />} label={<><Icon emoji="🕘" /> 操作の履歴</>} title="さっきの操作を一覧から戻す" ariaLabel="操作の履歴" onClick={() => openHistory()} />
        </ToolGroup>
        <GroupDivider />
        <ToolGroup caption="ほか">
          {voice.available &&
            (simple ? (
              <button
                className={voice.listening ? "btn-pill-danger px-3 py-2 text-base" : "btn-pill-outline px-3 py-2 text-base"}
                onClick={voice.onToggle}
                title={
                  voice.listening
                    ? voice.handsFree
                      ? "ハンズフリーで聞き取り中..."
                      : "聞き取り中..."
                    : `音声で操作(「〇〇を開始」「終了」のように話しかけて操作できます)${voice.handsFree ? " / ハンズフリーモードON" : ""}`
                }
                aria-label={voice.listening ? "聞き取り中" : "音声で操作"}
              >
                {voice.handsFree ? "🎧" : "🎤"}
              </button>
            ) : (
              <button
                className={`${voice.listening ? "btn-pill-danger" : "btn-pill-outline"} shrink-0 whitespace-nowrap px-3 py-1.5 text-xs`}
                onClick={voice.onToggle}
                title={`「〇〇を開始」「終了」のように話しかけて操作できます${voice.handsFree ? " / ハンズフリーモードON(連続で聞き取り、結果を読み上げます)" : ""}`}
              >
                {voice.listening
                  ? voice.handsFree
                    ? "🎧 ハンズフリー中..."
                    : "🎤 聞き取り中..."
                  : voice.handsFree
                    ? "🎧 音声で操作(ハンズフリー)"
                    : "🎤 音声で操作"}
              </button>
            ))}
        <button
          className={`${moreOpen ? "btn-pill" : "btn-pill-outline"} shrink-0 whitespace-nowrap ${simple ? "px-3 py-2 text-base" : "px-3 py-1.5 text-xs"}`}
          onClick={() => setMoreOpenStr(moreOpen ? "false" : "true")}
          aria-expanded={moreOpen}
          aria-label="その他の操作"
          title="予定の取り込み・テンプレートでの作り直しなど"
        >
          {/* 開閉の矢印は、ほかの「▶ 開く / ▼ たたむ」と同じく控えめな濃さにする。
              塗り(開いた時)と枠だけ(閉じた時)で文字色が変わるので、色ではなく不透明度で薄める */}
          {simple ? (
            "⋯"
          ) : (
            <>
              ⋯ その他 <span className="opacity-60">{moreOpen ? "▲" : "▼"}</span>
            </>
          )}
        </button>
        </ToolGroup>
      </div>
        {moreOpen && (
          <div className="flex w-full flex-wrap gap-2 border-t border-cream/10 pt-2" data-testid="today-toolbar-more">
            {props.showScheduleCsvTools && (
              <>
                <button className="btn-pill-outline text-sm" onClick={props.onDownloadScheduleTemplate}>
                  予定CSVテンプレート
                </button>
                <button
                  className="btn-pill-outline text-sm"
                  onClick={() => scheduleFileInputRef.current?.click()}
                  title={`予定CSV、またはカレンダーの.icsファイル（今日から${DEFAULT_IMPORT_DAYS}日以内の予定）を取り込みます`}
                >
                  予定インポート（CSV/.ics）
                </button>
                <input
                  ref={scheduleFileInputRef}
                  type="file"
                  accept=".csv,.ics,text/csv,text/calendar"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) props.onImportScheduleFile(file);
                    e.target.value = "";
                  }}
                />
              </>
            )}
            {props.hasTasks && (
              <button
                className="btn-pill-outline text-sm"
                onClick={props.onRegenerate}
                title="今日の作業を消して、テンプレートから作り直します"
              >
                テンプレートで作り直す
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
