"use client";

import { useEffect, useState } from "react";
import { subscribeCompletionPopup, type CompletionInfo } from "@/lib/completionPopup";
import { formatHms } from "@/lib/time";
import { completionLabel, useVisualMode } from "@/lib/theme";
import { buzz } from "@/lib/haptics";
import { recordHistory } from "@/lib/toast";
import { forestBloom } from "@/lib/forestScene";
import Icon from "./Icon";
import { useAkariLayout } from "@/components/akari/useAkariLayout";
import { isCompletionQuiet } from "@/lib/akari/quiet";

const DISPLAY_MS = 4500;
// 「元に戻す」を押せるよう、取り消せる完了は少し長く出しておく
const DISPLAY_MS_UNDO = 7000;

// 作業を完了するたびに、「何を・どれだけ完了したか」を右上にカード状のポップアップで
// 可視化する。トースト(toast.ts/ToastHost)が「元に戻す」向けの細いピルなのに対し、
// こちらは完了を実感できる情報量(作業名・区分・実績時間・予定との比較)を持たせた
// カードにする。複数件がほぼ同時に完了した場合(一括完了など)は下に積み重ねて表示する
export default function CompletionPopupHost() {
  const [items, setItems] = useState<CompletionInfo[]>([]);
  const { wordingThemedMode } = useVisualMode();
  // 灯りの書記(森の新しい形)では大きなカードを出さず、その場に小さな「済」の判子を押す(元に戻すは残す)
  const { akari } = useAkariLayout();

  useEffect(
    () =>
      subscribeCompletionPopup((info) => {
        // 灯りの下書きを確定した時の完了は出さない(灯りの「元に戻す」付きの知らせだけにし、元に戻すを二重にしない。lib/akari/quiet.ts)
        if (isCompletionQuiet()) return;
        buzz([12, 60, 12]);
        // 森ではヘッダーの蛍と月が一度だけ明るくなる(森以外はキャンバスが無いので何も起きない)
        forestBloom();
        if (info.undo) {
          // 完了の取り消しは操作の履歴からもできるように(お知らせのボタンと合わせて1回だけ効く)
          let done = false;
          const original = info.undo;
          const once = async () => {
            if (done) return;
            done = true;
            await original();
          };
          info.undo = once;
          recordHistory(`「${info.name}」を完了`, once);
        }
        setItems((prev) => [...prev, info]);
        setTimeout(() => {
          setItems((prev) => prev.filter((i) => i.id !== info.id));
        }, info.undo || info.next ? DISPLAY_MS_UNDO : DISPLAY_MS);
      }),
    []
  );

  if (items.length === 0) return null;

  if (akari) {
    return (
      <div className="flex w-72 max-w-full flex-col gap-2">
        {items.map((item) => (
          <AkariStamp key={item.id} item={item} onClose={() => setItems((prev) => prev.filter((i) => i.id !== item.id))} />
        ))}
      </div>
    );
  }

  // 置き場所はToastHostの列の中(通知と同じ列に縦に積む。別々に固定すると、完了と
  // デイリーチャレンジ達成のように同時に出るものが画面の上で重なっていた)
  return (
    <div className="flex w-72 max-w-full flex-col gap-2">
      {items.map((item, index) => (
        <CompletionCard
          key={item.id}
          item={item}
          mode={wordingThemedMode}
          // 森の小さな景色は先頭の1枚だけ(一括完了で積み重なった時に縦へ伸びすぎないように)
          diorama={index === 0}
          onClose={() => setItems((prev) => prev.filter((i) => i.id !== item.id))}
        />
      ))}
    </div>
  );
}

function CompletionCard({
  item,
  mode,
  diorama,
  onClose,
}: {
  item: CompletionInfo;
  mode: Parameters<typeof completionLabel>[0];
  diorama: boolean;
  onClose: () => void;
}) {
  const hasEstimate = item.estimatedSeconds > 0;
  const overSeconds = item.seconds - item.estimatedSeconds;
  const compareLabel = !hasEstimate ? null : overSeconds > 0 ? `予定より ${formatHms(overSeconds)} オーバー` : "予定内で完了";

  return (
    <div className={`completion-popup-card panel pointer-events-auto relative flex items-start gap-3 p-3.5 shadow-panel${diorama ? " cp-has-diorama" : ""}`}>
      {/* 森だけの飾り: 奥・中・手前の森と月の小さな景色(上の余白に敷く。ほかのモードでは display:none) */}
      {diorama && (
        <span className="cp-diorama" aria-hidden="true">
          <span className="cp-dio-moon" />
          <span className="cp-dio-layer cp-dio-far" />
          <span className="cp-dio-layer cp-dio-mid" />
          <span className="cp-dio-layer cp-dio-near" />
        </span>
      )}
      <span className="completion-seal mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-ink"><Icon emoji="✓" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[10px] font-bold uppercase tracking-widest text-accent">{completionLabel(mode)}</div>
        <div className="hero-name completion-name truncate text-sm font-bold text-cream">{item.name}</div>
        <div className="truncate text-xs text-cream/60">[{item.category}]</div>
        <div className="mt-1 flex items-center justify-between text-xs">
          <span className="num text-cream/85">実績 {formatHms(item.seconds)}</span>
          {compareLabel && (
            <span className={`tabular-nums ${overSeconds > 0 ? "text-alert" : "font-bold text-accent"}`}>{compareLabel}</span>
          )}
        </div>
        {item.next && (
          <button
            className="btn-pill mt-2 flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs"
            onClick={async () => {
              onClose();
              await item.next?.start();
            }}
            data-testid="completion-next"
          >
            <span className="min-w-0 truncate"><Icon emoji="▶" /> 次：{item.next.name}</span>
            <span className="shrink-0 text-[10px] font-normal opacity-75">{item.next.hint}</span>
          </button>
        )}
        {item.undo && (
          <button
            className="btn-pill-outline mt-2 px-3 py-1 text-xs"
            onClick={async () => {
              onClose();
              await item.undo?.();
            }}
          >
            ↩ 元に戻す（完了を取り消す）
          </button>
        )}
      </div>
      <button className="shrink-0 text-cream/40 hover:text-cream" onClick={onClose} aria-label="閉じる">
        ×
      </button>
    </div>
  );
}

// 灯りの書記の完了: 作業名と実績だけの細い札に「済」の判子。取り消せる完了は「元に戻す」を、
// 次にやる作業があれば大きなカードと同じ「次：…」(data-testid completion-next)を添える
function AkariStamp({ item, onClose }: { item: CompletionInfo; onClose: () => void }) {
  return (
    <div className="akari-stamp panel pointer-events-auto flex-wrap" role="status" data-testid="akari-stamp">
      <span className="akari-stamp-seal" aria-hidden="true">
        済
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-bold text-cream">{item.name}</div>
        <div className="num text-xs text-cream/60">実績 {formatHms(item.seconds)}</div>
      </div>
      {item.undo && (
        <button
          className="akari-stamp-undo"
          onClick={async () => {
            onClose();
            await item.undo?.();
          }}
        >
          元に戻す
        </button>
      )}
      <button className="akari-stamp-close" onClick={onClose} aria-label="閉じる">
        ×
      </button>
      {item.next && (
        <button
          className="btn-pill-outline flex w-full basis-full items-center justify-between gap-2 px-3 py-1 text-left text-xs"
          onClick={async () => {
            onClose();
            await item.next?.start();
          }}
          data-testid="completion-next"
        >
          <span className="min-w-0 truncate">次：{item.next.name}</span>
          <span className="shrink-0 text-[10px] font-normal opacity-75">{item.next.hint}</span>
        </button>
      )}
    </div>
  );
}
