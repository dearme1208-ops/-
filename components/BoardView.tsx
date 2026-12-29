"use client";

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useSetting } from "@/lib/settings";
import { useToday } from "@/lib/useToday";
import { formatDateJp } from "@/lib/time";
import { BOARD_FILE, BOARD_GROUPS, BOARD_STALE_MS, ballLabel, groupBoard, titleKey, type BoardTask } from "@/lib/boardData";
import { BOARD_UNASSIGNED_KEY, loadBoardFile, refreshBoard, useBoard } from "@/lib/boardStore";

// ToDo画面の「タスクボード」表示。部内タスクボードの内容を見るだけで、完了・編集・削除はできない

function Row({ t, sameAs, today }: { t: BoardTask; sameAs: (string | undefined)[] | undefined; today: string }) {
  const ball = t.done ? null : ballLabel(t, today);
  const [open, setOpen] = useState(false);
  const [showSame, setShowSame] = useState(false);
  const stepDone = t.steps.filter((s) => s.done).length;
  return (
    <li className="rounded-lg border border-cream/15 bg-ink/40 px-3 py-2" data-testid="board-row">
      <button className="block w-full text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {ball && (
          <span className="mb-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-bold" data-testid="board-ball">
            <span className={`rounded px-1.5 ${ball.mine ? "bg-alert/20 text-alert" : "bg-caution/20 text-caution"}`}>{ball.text}</span>
            {t.ballUntil && (
              <span className={ball.late ? "text-alert" : "font-normal text-cream/60"}>
                返事の期限 {formatDateJp(t.ballUntil)}
                {ball.late ? "（過ぎています）" : ""}
              </span>
            )}
          </span>
        )}
        <span className={`text-sm font-bold ${t.done ? "text-cream/55" : "text-cream"}`}>
          {t.important && <span className="mr-1 text-alert">★</span>}
          {t.title}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-cream/60">
          {t.due && <span>期限 {formatDateJp(t.due)}</span>}
          {t.doDate && <span>やる日 {formatDateJp(t.doDate)}</span>}
          {t.customer && <span>{t.customer}</span>}
          {t.list && <span>{t.list}</span>}
          {t.steps.length > 0 && <span>手順 {stepDone}/{t.steps.length}</span>}
          {t.repeat && <span>繰り返し: {t.repeat}</span>}
          {!t.assignee && <span className="rounded bg-cream/10 px-1.5 font-bold">担当なし</span>}
        </span>
      </button>
      {sameAs && (
        <button className="mt-1 rounded bg-caution/20 px-1.5 text-[11px] font-bold text-caution" onClick={() => setShowSame((v) => !v)}>
          工程表にも同じ件名あり
        </button>
      )}
      {sameAs && showSame && (
        <p className="mt-1 text-[11px] text-cream/70">
          工程表のToDoの期限: {sameAs.map((d) => (d ? formatDateJp(d) : "なし")).join("、")}
        </p>
      )}
      {open && (
        <div className="mt-2 space-y-1 border-t border-cream/10 pt-2 text-xs text-cream/80">
          {t.note ? <p className="whitespace-pre-wrap break-words">{t.note}</p> : <p className="text-cream/45">メモはありません</p>}
          {t.steps.map((s) => (
            <p key={s.id}>
              {s.done ? "☑" : "☐"} {s.title}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

export default function BoardView() {
  const { board, error } = useBoard();
  const today = useToday();
  const [unassignedStr, setUnassigned] = useSetting(BOARD_UNASSIGNED_KEY, "true");
  const showUnassigned = unassignedStr !== "false";
  const [doneOpen, setDoneOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    void refreshBoard();
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  // 工程表側のToDoは、同じ件名があるかを見るために読むだけ
  const own = useLiveQuery(async () => {
    const map = new Map<string, (string | undefined)[]>();
    for (const t of await db.todoTasks.toArray()) {
      if (t.completed) continue;
      const k = titleKey(t.title);
      map.set(k, [...(map.get(k) ?? []), t.dueDate]);
    }
    return map;
  }, []);

  const exported = board ? new Date(board.exportedAt) : null;
  const stale = exported ? now - exported.getTime() > BOARD_STALE_MS : false;
  const tasks = board ? board.tasks.filter((t) => showUnassigned || t.assignee) : [];
  const groups = groupBoard(tasks, today);
  const doneCount = board?.tasks.filter((t) => t.done).length ?? 0;

  return (
    <div className="space-y-3" data-testid="board-view">
      <div className="panel space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-base font-bold text-cream">タスクボード</h2>
          <span className="text-[11px] text-cream/55">見るだけ。変更はタスクボードで行います</span>
        </div>
        {exported && (
          <p className="text-xs text-cream/70" data-testid="board-time">
            {exported.getMonth() + 1}/{exported.getDate()} {exported.getHours()}時{String(exported.getMinutes()).padStart(2, "0")}分の時点
            （全{board!.tasks.length}件: 未完了{board!.tasks.length - doneCount}・完了{doneCount}
            {board!.skipped > 0 ? `・表示できない${board!.skipped}` : ""}）
          </p>
        )}
        {stale && <p className="text-xs font-bold text-caution">古い可能性があります（30分以上前の内容です）</p>}
        {error && (
          <p className="text-xs font-bold text-alert" data-testid="board-error">
            {error}
            {board ? "（前に読めた内容を表示しています）" : ""}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-cream/80">
            <input type="checkbox" className="h-4 w-4" checked={showUnassigned} onChange={(e) => setUnassigned(String(e.target.checked))} />
            担当なしも表示
          </label>
          <label className="btn-pill-outline cursor-pointer text-xs">
            ファイルを選んで読み込む
            <input
              type="file"
              accept=".json,application/json"
              className="sr-only"
              data-testid="board-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void loadBoardFile(f);
              }}
            />
          </label>
        </div>
        {!board && !error && (
          <p className="text-xs text-cream/60">
            まだ読み込んでいません。PCはAI連携タブで連携フォルダを選んでください。携帯は「ファイルを選んで読み込む」から、ドライブの{BOARD_FILE}を選んでください。
          </p>
        )}
      </div>
      {board &&
        BOARD_GROUPS.map(({ key, label }) => {
          const rows = groups[key];
          if (rows.length === 0) return null;
          const folded = key === "done" && !doneOpen;
          return (
            <section key={key} className="space-y-1.5" data-testid={`board-group-${key}`}>
              {key === "done" ? (
                <button className="text-sm font-bold text-cream/70" onClick={() => setDoneOpen((v) => !v)} aria-expanded={doneOpen}>
                  {doneOpen ? "▲" : "▼"} {label}（{rows.length}件）
                </button>
              ) : (
                <h3 className={`text-sm font-bold ${key === "overdue" ? "text-alert" : key === "today" ? "text-caution" : "text-cream/80"}`}>
                  {label}（{rows.length}件）
                </h3>
              )}
              {!folded && (
                <ul className="space-y-1.5">
                  {rows.map((t) => (
                    <Row key={t.id} t={t} today={today} sameAs={t.done ? undefined : own?.get(titleKey(t.title))} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
    </div>
  );
}
