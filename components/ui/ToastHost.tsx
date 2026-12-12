"use client";

import { useEffect, useState } from "react";
import { subscribeToasts, dismissToast, type ToastItem } from "@/lib/toast";
import { openHistory } from "@/lib/globalPanels";
import CompletionPopupHost from "./CompletionPopupHost";
import Icon from "./Icon";

// 画面下に貼りついているタブ列(本日の作業の「実行中/予定/完了/ボード」と計測中の帯 = .bottom-dock)が
// 画面のどれだけを占めているかを測り、お知らせをその上に出す。計測中の帯が出ると高さが変わるので、
// 固定の高さ(以前は5.5rem)では帯やタブにかぶっていた
function useDockOffset(): number {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      let covered = 0;
      document.querySelectorAll<HTMLElement>(".bottom-dock").forEach((el) => {
        if (el.offsetParent === null) return; // 裏に隠れているタブの帯は数えない
        const r = el.getBoundingClientRect();
        if (r.height === 0 || r.top >= window.innerHeight) return;
        covered = Math.max(covered, window.innerHeight - r.top);
      });
      setOffset((prev) => (Math.abs(prev - covered) < 1 ? prev : covered));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    // タブの切り替えや計測中の帯の出入りでも高さが変わるので、軽く見直し続ける
    const timer = window.setInterval(schedule, 700);
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  return offset;
}

export default function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dockOffset = useDockOffset();

  useEffect(() => subscribeToasts(setItems), []);

  return (
    // タブを覆わない所に出す: スマホは画面下のタブ列・計測中の帯のすぐ上(高さは測って合わせる)、
    // 広い画面は右下の隅(上の段のタブも下のタブ列も覆わない)。
    // ダイアログ(z-50)を開いたまま出た知らせの「元に戻す」も押せるよう、ダイアログより手前に置く
    <div
      className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4 sm:left-auto sm:right-4 sm:items-end sm:px-0"
      style={{ bottom: `calc(env(safe-area-inset-bottom) + ${Math.round(dockOffset) + 8}px)` }}
      role="status"
      aria-live="polite"
    >
      {/* 完了のお知らせ(元に戻す付き)を先頭に、その下に通知を積む */}
      <CompletionPopupHost />
      {/* toast: 操作が効いたことに気づけるよう、地を濃く・縁をアクセント色に灯す(globals.css) */}
      {items.map((t) => (
        <div
          key={t.id}
          className="toast panel toast-in pointer-events-auto flex max-w-full items-center gap-3 px-4 py-2.5 text-sm"
        >
          {/* 森だけに出る一枚の葉(emoji無しなので他のモードでは何も描かず、隙間も生まない)。
              印(icon)の指定がある知らせは葉の代わりにその線画を出す(emojiがあればほかのモードでは絵文字) */}
          <Icon name={t.icon ?? "leaf"} emoji={t.emoji} className="toast-leaf shrink-0 text-accent" />
          <span className="text-cream">{t.message}</span>
          {t.onUndo && (
            <button
              className="btn-pill-outline shrink-0 whitespace-nowrap text-xs"
              onClick={() => {
                t.onUndo?.();
                dismissToast(t.id);
              }}
            >
              元に戻す
            </button>
          )}
          {/* トーストは数秒で消えるが、操作の履歴からは後でも戻せる。その入口が本日の作業の
              操作の列にしか無く、ほかのタブでは気づけないので、取り消せる知らせの横にも置く */}
          {t.onUndo && (
            <button
              className="shrink-0 whitespace-nowrap text-xs text-cream/60 underline-offset-2 hover:text-cream hover:underline"
              onClick={() => {
                openHistory();
                dismissToast(t.id);
              }}
              title="操作の履歴を開く(さっきの操作を一覧から戻せます)"
            >
              履歴
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
