"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useAutoExport } from "@/lib/autoExport";
import {
  MAIL_STALE_WORKDAYS,
  MAIL_STATS_FILE,
  MAIL_STATS_KEY,
  customerRows,
  mailCheer,
  mailFiscalYear,
  mailYearKeys,
  parseMailStats,
  topMonths,
  workdaysSinceUpdate,
  type MailMeasure,
  type MailStats,
} from "@/lib/mailStats";
import { checkMailStats, clearMailStats, importMailStatsFile } from "@/lib/mailStatsSync";
import { showUndoToast } from "@/lib/toast";
import { useToday } from "@/lib/useToday";

// メールの記録。会社PCが数えた送信件数・文字数を、伸びが見える形で出す(読むだけの画面)

const UNIT: Record<MailMeasure, string> = { sent: "通", chars: "字" };
const CREAM = "rgb(var(--cream-rgb))";
const MUTED = "rgb(var(--cream-rgb) / 0.32)";
const ACCENT = "rgb(var(--accent-rgb))";
const INITIAL_CUSTOMERS = 6;

const fmt = (v: number) => v.toLocaleString("ja-JP");
const monthName = (ym: string) => `${ym.slice(0, 4)}年${Number(ym.slice(5))}月`;
const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: { key: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex overflow-hidden rounded-full border border-cream/40">
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          aria-pressed={value === it.key}
          onClick={() => onChange(it.key)}
          className={`min-h-[34px] px-3.5 py-1.5 text-xs font-bold ${value === it.key ? "bg-cream text-ink" : "text-cream/80 hover:bg-cream/10"}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  );
}

function Tile({ label, value, unit, lines }: { label: string; value: string; unit?: string; lines: string[] }) {
  return (
    <div className="panel min-w-0 p-3">
      <div className="text-xs text-cream/60">{label}</div>
      <div className="font-display text-2xl font-bold text-cream sm:text-3xl">
        {value}
        {unit && <span className="ml-1 text-sm">{unit}</span>}
      </div>
      {lines.map((l) => (
        <div key={l} className="text-xs text-cream/60">
          {l}
        </div>
      ))}
    </div>
  );
}

function MonthlyChart({
  stats,
  measure,
  selected,
  onSelect,
}: {
  stats: MailStats;
  measure: MailMeasure;
  selected: number | null;
  onSelect: (i: number | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setWidth(Math.floor(el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const months = stats.months;
  const H = 210;
  const L = measure === "sent" ? 34 : 44;
  const R = 6;
  const TOP = 26;
  const BOTTOM = 36;
  const slot = (Math.max(width, 240) - L - R) / months.length;
  const barW = Math.min(24, Math.max(2, slot - 2.5));
  const max = Math.max(1, ...months.map((m) => m[measure]));
  // 目盛りは4〜5本になる、きりのよい幅にする
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * pow).find((v) => v >= raw) ?? raw);
  const yMax = Math.ceil(max / step) * step;
  const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / yMax);
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
  const tickLabel = (v: number) => (v >= 10000 ? `${(v / 10000).toLocaleString("ja-JP", { maximumFractionDigits: 1 })}万` : fmt(v));
  const best = topMonths(stats, measure, 1)[0];
  const currentFy = mailFiscalYear(months[months.length - 1].ym);

  const groups: { fy: string; from: number; to: number }[] = [];
  months.forEach((m, i) => {
    const fy = mailFiscalYear(m.ym);
    const g = groups[groups.length - 1];
    if (g?.fy === fy) g.to = i;
    else groups.push({ fy, from: i, to: i });
  });

  function indexAt(clientX: number): number | null {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return null;
    const i = Math.floor((clientX - box.left - L) / slot);
    return i >= 0 && i < months.length ? i : null;
  }
  function onKeyDown(e: KeyboardEvent) {
    const cur = selected ?? months.length;
    if (e.key === "ArrowLeft") onSelect(Math.max(0, cur - 1));
    else if (e.key === "ArrowRight") onSelect(Math.min(months.length - 1, cur + 1));
    else if (e.key === "Escape") onSelect(null);
    else return;
    e.preventDefault();
  }

  return (
    <div
      ref={boxRef}
      className="w-full"
      style={{ height: H, touchAction: "pan-y" }}
      onPointerMove={(e: PointerEvent) => {
        if (e.pointerType === "mouse") onSelect(indexAt(e.clientX));
      }}
      onPointerLeave={(e: PointerEvent) => {
        if (e.pointerType === "mouse") onSelect(null);
      }}
      onClick={(e) => onSelect(indexAt(e.clientX))}
    >
      {width > 0 && (
        <svg
          width={width}
          height={H}
          tabIndex={0}
          role="img"
          onKeyDown={onKeyDown}
          aria-label={`月ごとの${measure === "sent" ? "送信件数" : "文字数"}の棒グラフ。最高は${monthName(best.ym)}の${fmt(best[measure])}${UNIT[measure]}。左右の矢印で月を選べます。`}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={width - R} y1={y(v)} y2={y(v)} stroke={`rgb(var(--cream-rgb) / ${v === 0 ? 0.35 : 0.1})`} />
              <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="rgb(var(--cream-rgb) / 0.64)">
                {tickLabel(v)}
              </text>
            </g>
          ))}
          {months.map((m, i) => {
            const x = L + i * slot + (slot - barW) / 2;
            const top = y(m[measure]);
            const r = Math.min(4, barW / 2, y(0) - top);
            const month = Number(m.ym.slice(5));
            const isBest = m === best;
            return (
              <g key={m.ym}>
                <path
                  d={`M${x} ${y(0)}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + barW - r}Q${x + barW} ${top} ${x + barW} ${top + r}V${y(0)}Z`}
                  fill={isBest ? ACCENT : mailFiscalYear(m.ym) === currentFy ? CREAM : MUTED}
                  stroke={selected === i ? CREAM : undefined}
                  strokeWidth={selected === i ? 2 : undefined}
                />
                {isBest && (
                  <text x={Math.min(Math.max(x + barW / 2, L + 46), width - R - 46)} y={top - 7} textAnchor="middle" fontSize={12} fontWeight={700} fill={CREAM}>
                    最高 {fmt(m[measure])}
                    {UNIT[measure]}
                  </text>
                )}
                {(month === 4 || month === 10) && slot * 6 > 26 && (
                  <text x={x + barW / 2} y={H - BOTTOM + 15} textAnchor="middle" fontSize={11} fill="rgb(var(--cream-rgb) / 0.64)">
                    {month}月
                  </text>
                )}
              </g>
            );
          })}
          {groups.map((g) => {
            const x0 = L + g.from * slot;
            const x1 = L + (g.to + 1) * slot;
            return (
              <g key={g.fy}>
                {g.from > 0 && <line x1={x0} x2={x0} y1={y(0)} y2={H - 2} stroke="rgb(var(--cream-rgb) / 0.25)" />}
                {x1 - x0 > 50 && (
                  <text x={(x0 + x1) / 2} y={H - 5} textAnchor="middle" fontSize={11} fill="rgb(var(--cream-rgb) / 0.64)">
                    {g.fy}年度
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

function AverageBars({ stats, measure, title }: { stats: MailStats; measure: MailMeasure; title: string }) {
  const keys = mailYearKeys(stats);
  const rows = keys.map((k) => ({ k, v: stats.years[k].days > 0 ? stats.years[k][measure] / stats.years[k].days : 0 }));
  const max = Math.max(1, ...rows.map((r) => r.v));
  return (
    <div className="mt-3">
      <h4 className="mb-1 text-xs font-bold text-cream/80">{title}</h4>
      {rows.map((r, i) => (
        <div key={r.k} className="flex items-center gap-2 py-0.5 text-xs">
          <div className="w-[4.5rem] shrink-0 text-cream/80">{r.k}年度</div>
          <div className="min-w-0 flex-1">
            <div className="h-3 rounded-r" style={{ width: `${(r.v / max) * 100}%`, background: i === rows.length - 1 ? CREAM : MUTED }} />
          </div>
          <div className="w-14 shrink-0 text-right tabular-nums text-cream">{r.v < 100 ? r.v.toFixed(1) : fmt(Math.round(r.v))}</div>
        </div>
      ))}
    </div>
  );
}

function RecordCard({ stats, measure }: { stats: MailStats; measure: MailMeasure }) {
  const [first, ...rest] = topMonths(stats, measure);
  return (
    <div className="min-w-0 rounded-lg border border-cream/10 bg-ink/40 p-3">
      <div className="text-xs text-cream/60">1か月の{measure === "sent" ? "件数" : "文字数"}</div>
      <div className="font-display text-xl font-bold text-cream">
        {fmt(first[measure])}
        <span className="ml-1 text-xs">{UNIT[measure]}</span>
      </div>
      <div className="text-xs text-cream/80">{monthName(first.ym)}</div>
      {rest.length > 0 && (
        <div className="mt-2 space-y-1 border-t border-cream/10 pt-2 text-xs text-cream/60">
          {rest.map((m, i) => (
            <div key={m.ym} className="flex flex-wrap justify-between gap-x-2">
              <span>
                {i + 2}位 {monthName(m.ym)}
              </span>
              <span className="tabular-nums">
                {fmt(m[measure])}
                {UNIT[measure]}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function CustomerLine({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
  return (
    <div className="flex h-5 items-center gap-2" title={`${label} ${fmt(value)}通`}>
      <div className="min-w-0 flex-1">
        {value > 0 && <div className="h-3 min-w-[2px] rounded-r" style={{ width: `${(value / max) * 100}%`, background: color }} />}
      </div>
      <div className="w-12 shrink-0 text-right text-xs tabular-nums text-cream">
        <span className="sr-only">{label}</span>
        {fmt(value)}
      </div>
    </div>
  );
}

/** ファイルを選んで読み込む(連携フォルダを使えない端末向け) */
function FileLoader({ hasData }: { hasData: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <button className="btn-pill-outline px-4 py-2 text-xs" onClick={() => inputRef.current?.click()}>
        数字のファイルを読み込む
      </button>
      {hasData && (
        <button className="btn-pill-outline px-4 py-2 text-xs" onClick={() => void clearMailStats().then(() => showUndoToast("この端末のメールの数字を消しました"))}>
          この端末の数字を消す
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-label="メールの数字のファイル"
        onChange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          if (!file) return;
          const ok = await importMailStatsFile(file);
          input.value = "";
          showUndoToast(ok ? "メールの数字を読み込みました" : `読み込めませんでした。${MAIL_STATS_FILE} を選んでください`);
        }}
      />
    </div>
  );
}

export default function MailStatsSection() {
  const today = useToday();
  const folder = useAutoExport();
  const row = useLiveQuery(async () => ({ value: (await db.settings.get(MAIL_STATS_KEY))?.value ?? "" }), []);
  const stats = useMemo(() => (row?.value ? parseMailStats(row.value) : null), [row?.value]);
  const [measure, setMeasure] = useState<MailMeasure>("sent");
  const [period, setPeriod] = useState<"fy" | "all">("fy");
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);

  // 開いた時にすぐ最新を見に行く(1分の見回りを待たせない)
  useEffect(() => {
    void checkMailStats();
  }, []);

  if (row === undefined) return null;
  if (!stats) {
    return (
      <div className="space-y-4">
        <h2 className="font-display text-xl font-bold text-cream">メールの記録</h2>
        <div className="panel space-y-3 p-4">
          <h3 className="text-sm font-bold text-cream/85">まだ数字がありません</h3>
          <p className="text-xs leading-relaxed text-cream/65">
            {folder.status === "on" || folder.status === "paused"
              ? `連携フォルダ「${folder.folderName}」に ${MAIL_STATS_FILE} が届くと、自動でここに出ます。`
              : folder.status === "needsPermission"
                ? "連携フォルダを読む許可が切れています。「AI連携」のタブで許可し直すと、自動でここに出ます。"
                : `この端末は連携フォルダにつながっていません。${MAIL_STATS_FILE} を選んで読み込むと、ここに出ます。`}
          </p>
          <FileLoader hasData={false} />
        </div>
      </div>
    );
  }

  const years = mailYearKeys(stats);
  const fy = stats.years[years[years.length - 1]];
  const lastIndex = stats.months.length - 1;
  const month = stats.months[lastIndex];
  const total = years.reduce((a, k) => ({ sent: a.sent + stats.years[k].sent, chars: a.chars + stats.years[k].chars }), { sent: 0, chars: 0 });
  const stale = workdaysSinceUpdate(stats, today);
  const isStale = stale >= MAIL_STALE_WORKDAYS;
  const cheer = isStale ? null : mailCheer(stats);
  const updated = new Date(stats.updatedAt);
  const todayStats = stats.today?.date === today ? stats.today : null;
  const shownIndex = selected !== null && selected <= lastIndex ? selected : null;
  const shown = stats.months[shownIndex ?? lastIndex];
  const rows = customerRows(stats, period === "fy" ? years.slice(-1) : years);
  const rowMax = Math.max(1, ...rows.map((r) => Math.max(r.sent, r.recv)));
  const visibleRows = showAll ? rows : rows.slice(0, INITIAL_CUSTOMERS);

  return (
    <div className="space-y-4" data-testid="mail-stats">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-display text-xl font-bold text-cream">メールの記録</h2>
        <span className="text-xs text-cream/60">
          送信は{shortDate(stats.through)}まで（{updated.getMonth() + 1}/{updated.getDate()} {updated.getHours()}:{String(updated.getMinutes()).padStart(2, "0")}に集計）
        </span>
      </div>

      {isStale && (
        <div role="status" className="rounded-xl border border-caution/50 bg-caution/10 px-4 py-2.5 text-sm text-cream">
          ⚠ 数字の更新が{stale}営業日止まっています。出ているのは{shortDate(stats.through)}までの数字です。
        </div>
      )}
      {cheer && (
        <div className="border-l-[3px] border-accent pl-3.5">
          <p className="text-base font-bold text-cream sm:text-lg">{cheer.title}</p>
          <p className="text-xs leading-relaxed text-cream/60">{cheer.detail}</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {todayStats ? (
          <Tile label="今日" value={fmt(todayStats.sent)} unit="通" lines={[`${fmt(todayStats.chars)}字、返信 ${fmt(todayStats.replies)}通`]} />
        ) : (
          <Tile label="今日" value="－" lines={["会社PCで数えると出ます"]} />
        )}
        <Tile label={`${Number(month.ym.slice(5))}月`} value={fmt(month.sent)} unit="通" lines={[`${fmt(month.chars)}字`]} />
        <Tile label={`${years[years.length - 1]}年度`} value={fmt(fy.sent)} unit="通" lines={[`${fmt(fy.chars)}字`, `うち返信 ${fmt(fy.replies)}通`]} />
        <Tile label={`${monthName(stats.months[0].ym)}から`} value={fmt(total.sent)} unit="通" lines={[`${fmt(total.chars)}字`]} />
      </div>

      <div className="panel p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-cream/85">月ごとの送信</h3>
          <Segmented
            label="グラフの数字"
            value={measure}
            onChange={setMeasure}
            items={[
              { key: "sent", label: "件数" },
              { key: "chars", label: "文字数" },
            ]}
          />
        </div>
        <div className="min-h-[2.75rem] text-sm text-cream" aria-live="polite">
          <b>{monthName(shown.ym)}</b>
          {shownIndex === null && <span className="text-xs text-cream/60">（{shortDate(stats.through)}まで）</span>}
          <span className="ml-3">
            {fmt(shown.sent)}通・{fmt(shown.chars)}字
          </span>
          <div className="text-xs text-cream/60">
            社外 {fmt(shown.out)}通、社内 {fmt(shown.in)}通
            {shownIndex === null && "。棒を押すと月の数字が出ます"}
          </div>
        </div>
        <MonthlyChart stats={stats} measure={measure} selected={shownIndex} onSelect={setSelected} />
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-cream/60">
          <LegendItem color={CREAM} label="今年度" />
          <LegendItem color={MUTED} label="前の年度" />
          <LegendItem color={ACCENT} label="最高の月" />
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-cream/80">数字の表で見る</summary>
          <table className="mt-2 w-full text-right text-xs tabular-nums text-cream/80">
            <thead>
              <tr className="border-b border-cream/20">
                <th className="py-1 text-left">月</th>
                <th>件数</th>
                <th>社外</th>
                <th>社内</th>
                <th>文字数</th>
              </tr>
            </thead>
            <tbody>
              {[...stats.months].reverse().map((m) => (
                <tr key={m.ym} className="border-b border-cream/10">
                  <td className="py-1 text-left">{monthName(m.ym)}</td>
                  <td>{fmt(m.sent)}</td>
                  <td>{fmt(m.out)}</td>
                  <td>{fmt(m.in)}</td>
                  <td>{fmt(m.chars)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="panel p-4">
          <h3 className="mb-3 text-sm font-bold text-cream/85">これまでの最高記録</h3>
          <div className="grid grid-cols-2 gap-2.5">
            <RecordCard stats={stats} measure="sent" />
            <RecordCard stats={stats} measure="chars" />
          </div>
        </div>
        <div className="panel p-4">
          <h3 className="text-sm font-bold text-cream/85">1日の平均</h3>
          <AverageBars stats={stats} measure="sent" title="件数（通）" />
          <AverageBars stats={stats} measure="chars" title="文字数（字）" />
          <p className="mt-2 text-xs text-cream/60">1通でも送った日だけで割っています。</p>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="panel p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-cream/85">お客様ごと（多い順）</h3>
            <Segmented
              label="期間"
              value={period}
              onChange={setPeriod}
              items={[
                { key: "fy", label: "今年度" },
                { key: "all", label: "全期間" },
              ]}
            />
          </div>
          <div className="mb-1 flex flex-wrap gap-x-4 text-xs text-cream/60">
            <LegendItem color={CREAM} label="送信（通）" />
            <LegendItem color={MUTED} label="受信（通、CCを含む）" />
          </div>
          <div className="divide-y divide-cream/10">
            {visibleRows.map((r) => (
              <div key={r.name} className="flex items-center gap-2.5 py-2">
                <div className="w-28 shrink-0 break-words text-xs text-cream/90 sm:w-56 sm:text-sm">{r.name}</div>
                <div className="min-w-0 flex-1">
                  <CustomerLine value={r.sent} max={rowMax} color={CREAM} label="送信" />
                  <CustomerLine value={r.recv} max={rowMax} color={MUTED} label="受信" />
                </div>
              </div>
            ))}
          </div>
          {rows.length > INITIAL_CUSTOMERS && (
            <button className="w-full border-t border-cream/10 pt-3 text-xs font-bold text-cream/80" onClick={() => setShowAll(!showAll)}>
              {showAll ? "たたむ" : `ほか${rows.length - INITIAL_CUSTOMERS}社を見る`}
            </button>
          )}
        </div>
      )}

      <div className="space-y-2 text-xs text-cream/60">
        {stats.excluded > 0 && <p>自分のGmailへの転送、空欄の転送、自分あてなど{fmt(stats.excluded)}通は、件数に入れていません。</p>}
        <details>
          <summary className="cursor-pointer">この端末の数字</summary>
          <div className="mt-2">
            <FileLoader hasData />
          </div>
        </details>
      </div>
    </div>
  );
}
