"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { daysBetweenDateStrs, formatHms } from "@/lib/time";
import { useToday } from "@/lib/useToday";
import { sendMiniCommand } from "@/lib/miniCommands";
import { isRecurringTodo } from "@/lib/overdueGroups";
import type { TodoTask } from "@/lib/types";
import Icon from "@/components/ui/Icon";

// ミニ表示。PCのChrome/Edgeの「ドキュメント ピクチャインピクチャ」で、ほかのウィンドウの上に
// ずっと浮かぶ小さな窓を開き、ToDoの期日の件数と、いま計っている作業・タイマーを出す。
// ブラウザの仕様でボタンを押した時にしか開けず、アプリを閉じると窓も閉じる。表示だけで、データは書き換えない
type PipWindow = Window;
type PipApi = { requestWindow(o?: { width?: number; height?: number }): Promise<PipWindow>; window: PipWindow | null };

function pipApi(): PipApi | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture ?? null;
}

// 本体の見た目(スタイルシート・モード・配色の変数)を、新しい窓へそのまま写す
function copyLook(target: PipWindow) {
  const src = document.documentElement;
  const dst = target.document.documentElement;
  for (const a of Array.from(src.attributes)) dst.setAttribute(a.name, a.value);
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules).map((r) => r.cssText).join("\n");
      const style = target.document.createElement("style");
      style.textContent = css;
      target.document.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = target.document.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        target.document.head.appendChild(link);
      }
    }
  }
  target.document.body.className = document.body.className;
}

const NO_PARENTS = new Map<string, TodoTask>();

function Stat({ n, label, tone }: { n: number; label: string; tone: "alert" | "caution" | "plain" }) {
  const color = n === 0 ? "text-cream/45" : tone === "alert" ? "text-alert" : tone === "caution" ? "text-caution" : "text-cream";
  return (
    <div className="flex flex-1 flex-col items-center rounded-lg border border-cream/15 bg-ink/60 py-2" data-testid={`mini-${label}`}>
      <span className={`text-3xl font-bold leading-none tabular-nums ${color}`}>{n}</span>
      <span className="mt-1 text-[11px] font-bold text-cream/80">{label}</span>
    </div>
  );
}

function MiniContent({ onOpenApp }: { onOpenApp: () => void }) {
  const today = useToday();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const todos = useLiveQuery(() => db.todoTasks.filter((t) => !t.completed && !!t.dueDate).toArray(), []);
  // 定期の押し忘れは「期限超過」に数えない(ToDoタブの「期限切れ」の件数と揃える)
  const recurringParents = useLiveQuery(
    async () => new Map((await db.todoTasks.filter((t) => !!t.recurrence).toArray()).map((t) => [t.id, t])),
    []
  );
  const running = useLiveQuery(
    async () => (await db.dailyTasks.where("date").equals(today).toArray()).find((t) => t.status === "running" && !t.isProvisional),
    [today]
  );
  let overdue = 0;
  let dueToday = 0;
  let soon = 0;
  for (const t of todos ?? []) {
    const d = daysBetweenDateStrs(t.dueDate!, today);
    if (d > 0) {
      if (!isRecurringTodo(t, recurringParents ?? NO_PARENTS)) overdue++;
    }
    else if (d === 0) dueToday++;
    else if (d >= -7) soon++;
  }
  const openStart = running?.segments.find((s) => s.end === undefined)?.start;
  const elapsedSec = running ? Math.max(0, Math.floor(((running.accumulatedMs ?? 0) + (openStart ? now - openStart : 0)) / 1000)) : 0;
  const clock = new Date(now).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  return (
    <div className="min-h-screen space-y-2 bg-ink p-2.5 text-cream" data-testid="mini-window">
      <div className="flex gap-2">
        <Stat n={overdue} label="期限超過" tone="alert" />
        <Stat n={dueToday} label="本日" tone="caution" />
        <Stat n={soon} label="7日以内" tone="plain" />
      </div>
      <div className="rounded-lg border border-cream/15 bg-panel px-3 py-2">
        {running ? (
          <>
            <button
              className="block w-full text-left"
              onClick={() => {
                sendMiniCommand({ kind: "detail", taskId: running.id });
                onOpenApp();
              }}
              title="工程表を前に出して、この作業の内容を開く"
              data-testid="mini-detail"
            >
              <span className="block truncate text-[11px] text-cream/55">{running.category}</span>
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-bold">{running.name}</span>
                <span className="shrink-0 text-xl font-bold tabular-nums" data-testid="mini-timer">{formatHms(elapsedSec)}</span>
              </span>
            </button>
            <div className="mt-2 flex gap-2">
              <button className="btn-pill-outline flex-1 px-2 py-1.5 text-xs" onClick={() => sendMiniCommand({ kind: "pause", taskId: running.id })} data-testid="mini-pause">
                ⏸ 一時停止
              </button>
              <button className="btn-pill flex-1 px-2 py-1.5 text-xs" onClick={() => sendMiniCommand({ kind: "finish", taskId: running.id })} data-testid="mini-finish">
                ✅ 終了
              </button>
            </div>
          </>
        ) : (
          <span className="block text-sm text-cream/55">計測中の作業はありません</span>
        )}
      </div>
      <div className="text-right text-[10px] tabular-nums text-cream/40">{today} {clock} 時点</div>
    </div>
  );
}

export default function MiniWindow({ className = "" }: { className?: string }) {
  const [pip, setPip] = useState<PipWindow | null>(null);
  const [supported, setSupported] = useState(false);
  useEffect(() => setSupported(!!pipApi()), []);
  useEffect(() => {
    if (!pip) return;
    const onHide = () => setPip(null);
    pip.addEventListener("pagehide", onHide);
    return () => pip.removeEventListener("pagehide", onHide);
  }, [pip]);
  if (!supported) return null;

  async function open() {
    const api = pipApi();
    if (!api) return;
    if (api.window) {
      api.window.close();
      return;
    }
    try {
      const w = await api.requestWindow({ width: 360, height: 230 });
      copyLook(w);
      w.document.title = "工程表 ミニ表示";
      setPip(w);
    } catch {
      // 開けなかった(許可されない・すでに別の窓がある)ときは何もしない
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={open} title="ほかのウィンドウの上に浮かぶ小さな窓に、ToDoの期日と計測中の作業を出す" aria-pressed={!!pip}>
        <Icon emoji="🗂" /> ミニ表示
      </button>
      {pip && createPortal(<MiniContent onOpenApp={() => window.focus()} />, pip.document.body)}
    </>
  );
}
